const std = @import("std");
const net = std.Io.net;

pub const Peer = u128;

pub fn peerOf(address: net.IpAddress) Peer {
    return switch (address) {
        .ip4 => |ip4| std.mem.readInt(u32, &ip4.bytes, .big),
        .ip6 => |ip6| if (net.Ip4Address.fromIp6(ip6)) |ip4|
            std.mem.readInt(u32, &ip4.bytes, .big)
        else
            std.mem.readInt(u128, &ip6.bytes, .big),
    };
}

pub const Taken = enum { taken, full, peer_full };

pub fn Connections(comptime capacity: usize) type {
    return struct {
        const Self = @This();

        peers: [capacity]Peer = undefined,
        len: usize = 0,

        pub fn release(self: *Self, peer: Peer) void {
            const index = std.mem.findScalar(Peer, self.peers[0..self.len], peer) orelse return;

            self.len -= 1;
            self.peers[index] = self.peers[self.len];
        }

        pub fn take(self: *Self, peer: Peer, total: usize, per_peer: usize) Taken {
            if (self.len >= @min(total, capacity)) return .full;
            if (std.mem.countScalar(Peer, self.peers[0..self.len], peer) >= per_peer) return .peer_full;

            self.peers[self.len] = peer;
            self.len += 1;

            return .taken;
        }
    };
}

pub const Refusal = enum { first, repeat };

pub fn Refused(comptime capacity: usize) type {
    return struct {
        const Self = @This();

        peers: [capacity]Peer = undefined,
        len: usize = 0,

        pub fn forget(self: *Self, peer: Peer) void {
            const index = std.mem.findScalar(Peer, self.peers[0..self.len], peer) orelse return;

            self.forgetAt(index);
        }

        pub fn refuse(self: *Self, peer: Peer) Refusal {
            if (std.mem.findScalar(Peer, self.peers[0..self.len], peer) != null) return .repeat;

            if (self.len == capacity) self.forgetAt(0);

            self.peers[self.len] = peer;
            self.len += 1;

            return .first;
        }

        fn forgetAt(self: *Self, index: usize) void {
            std.mem.copyForwards(Peer, self.peers[index .. self.len - 1], self.peers[index + 1 .. self.len]);
            self.len -= 1;
        }
    };
}

pub fn victim(waiting: []const Peer) usize {
    var chosen: usize = 0;
    var chosen_count: usize = 0;

    for (waiting, 0..) |peer, index| {
        var count: usize = 0;
        for (waiting) |other| {
            if (other == peer) count += 1;
        }

        if (count > chosen_count) {
            chosen = index;
            chosen_count = count;
        }
    }

    return chosen;
}

const testing = std.testing;

const kitchen: Peer = 1;
const lounge: Peer = 2;
const study: Peer = 3;

const speaker: net.Ip4Address = .{ .bytes = .{ 10, 0, 0, 1 }, .port = 51_000 };

test "admission: knows a connection by the peer it came from" {
    try testing.expectEqual(0x0a00_0001, peerOf(.{ .ip4 = speaker }));
}

test "admission: knows the same peer whatever port it dialled from" {
    const redialled: net.Ip4Address = .{ .bytes = speaker.bytes, .port = 62_000 };

    try testing.expectEqual(peerOf(.{ .ip4 = speaker }), peerOf(.{ .ip4 = redialled }));
}

test "admission: knows a v4-mapped address as the bare one" {
    try testing.expectEqual(peerOf(.{ .ip4 = speaker }), peerOf(.{ .ip6 = .fromIp4(speaker) }));
}

test "admission: tells two peers apart" {
    const neighbour: net.Ip4Address = .{ .bytes = .{ 10, 0, 0, 2 }, .port = speaker.port };

    try testing.expect(peerOf(.{ .ip4 = speaker }) != peerOf(.{ .ip4 = neighbour }));
}

test "admission: connections take one address up to its share and no further" {
    var connections: Connections(4) = .{};

    try testing.expectEqual(Taken.taken, connections.take(kitchen, 4, 2));
    try testing.expectEqual(Taken.taken, connections.take(kitchen, 4, 2));
    try testing.expectEqual(Taken.peer_full, connections.take(kitchen, 4, 2));
}

test "admission: connections take another address while one holds its share" {
    var connections: Connections(4) = .{};

    _ = connections.take(kitchen, 4, 2);
    _ = connections.take(kitchen, 4, 2);

    try testing.expectEqual(Taken.taken, connections.take(lounge, 4, 2));
}

test "admission: connections are full once the total is reached" {
    var connections: Connections(4) = .{};

    _ = connections.take(kitchen, 3, 2);
    _ = connections.take(lounge, 3, 2);
    _ = connections.take(study, 3, 2);

    try testing.expectEqual(Taken.full, connections.take(lounge, 3, 2));
}

test "admission: releasing a connection frees its address's share" {
    var connections: Connections(4) = .{};

    _ = connections.take(kitchen, 4, 2);
    _ = connections.take(kitchen, 4, 2);
    try testing.expectEqual(Taken.peer_full, connections.take(kitchen, 4, 2));

    connections.release(kitchen);

    try testing.expectEqual(Taken.taken, connections.take(kitchen, 4, 2));
}

test "admission: the victim comes from the peer holding the most waiting connections" {
    try testing.expectEqual(1, victim(&.{ lounge, kitchen, kitchen }));
}

test "admission: the victim is that peer's oldest waiting connection" {
    try testing.expectEqual(1, victim(&.{ lounge, kitchen, lounge, kitchen, kitchen }));
}

test "admission: between peers holding as many, the victim is the oldest connection" {
    try testing.expectEqual(1, victim(&.{ study, kitchen, lounge, lounge, kitchen }));
}

test "admission: a newcomer from a peer with nothing else waiting is never the victim" {
    try testing.expect(victim(&.{ kitchen, lounge, study }) != 2);
}

test "admission: a refusal from an address already refused is a repeat" {
    var refused: Refused(4) = .{};

    try testing.expectEqual(Refusal.first, refused.refuse(kitchen));
    try testing.expectEqual(Refusal.repeat, refused.refuse(kitchen));
}

test "admission: a refusal from another address is a first" {
    var refused: Refused(4) = .{};

    _ = refused.refuse(kitchen);

    try testing.expectEqual(Refusal.first, refused.refuse(lounge));
}

test "admission: a refusal after its address was forgotten is a first again" {
    var refused: Refused(4) = .{};

    _ = refused.refuse(kitchen);
    refused.forget(kitchen);

    try testing.expectEqual(Refusal.first, refused.refuse(kitchen));
}

test "admission: refusals forget their oldest address to make room for a new one" {
    var refused: Refused(2) = .{};

    _ = refused.refuse(kitchen);
    _ = refused.refuse(lounge);
    _ = refused.refuse(study);

    try testing.expectEqual(Refusal.repeat, refused.refuse(lounge));
    try testing.expectEqual(Refusal.first, refused.refuse(kitchen));
}

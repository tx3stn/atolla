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

pub const max_allowed_networks = 64;

const Network = struct {
    address: u32,
    mask: u32,

    fn parse(text: []const u8) ?Network {
        const slash = std.mem.findScalar(u8, text, '/');
        const prefix = if (slash) |at_slash| parsePrefix(text[at_slash + 1 ..]) orelse return null else 32;
        const ip4 = net.Ip4Address.parse(if (slash) |at_slash| text[0..at_slash] else text, 0) catch return null;
        const mask: u32 = if (prefix == 0) 0 else ~@as(u32, 0) << @intCast(32 - prefix);

        return .{ .address = std.mem.readInt(u32, &ip4.bytes, .big) & mask, .mask = mask };
    }

    fn contains(self: Network, ip4: u32) bool {
        return ip4 & self.mask == self.address;
    }
};

fn parsePrefix(text: []const u8) ?u6 {
    if (text.len == 0 or text.len > 2) return null;
    if (text.len == 2 and text[0] == '0') return null;

    for (text) |byte| {
        if (!std.ascii.isDigit(byte)) return null;
    }

    const prefix = std.fmt.parseInt(u6, text, 10) catch return null;

    return if (prefix <= 32) prefix else null;
}

pub const Allowed = struct {
    networks: [max_allowed_networks]Network = undefined,
    len: usize = 0,

    pub fn fromJson(text: []const u8) ?Allowed {
        var scratch: [16 * 1024]u8 = undefined;
        var fixed: std.heap.FixedBufferAllocator = .init(&scratch);

        const entries = std.json.parseFromSliceLeaky([]const []const u8, fixed.allocator(), text, .{}) catch
            return null;

        if (entries.len > max_allowed_networks) return null;

        var allowed: Allowed = .{};
        for (entries) |entry| {
            allowed.networks[allowed.len] = Network.parse(entry) orelse return null;
            allowed.len += 1;
        }

        return allowed;
    }

    pub fn admits(self: *const Allowed, address: net.IpAddress) bool {
        const ip4 = ip4Of(address) orelse return false;

        for (self.networks[0..self.len]) |network| {
            if (network.contains(ip4)) return true;
        }

        return false;
    }
};

fn ip4Of(address: net.IpAddress) ?u32 {
    return switch (address) {
        .ip4 => |ip4| std.mem.readInt(u32, &ip4.bytes, .big),
        .ip6 => |ip6| if (net.Ip4Address.fromIp6(ip6)) |ip4| std.mem.readInt(u32, &ip4.bytes, .big) else null,
    };
}

var allowed_networks: Allowed = only_loopback: {
    var allowed: Allowed = .{};
    allowed.networks[0] = .{ .address = 0x7f00_0000, .mask = 0xff00_0000 };
    allowed.len = 1;

    break :only_loopback allowed;
};

pub fn setAllowedNetworks(json: []const u8) bool {
    allowed_networks = Allowed.fromJson(json) orelse return false;

    return true;
}

pub fn admits(address: net.IpAddress) bool {
    return allowed_networks.admits(address);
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

const default_networks =
    \\["127.0.0.0/8","10.0.0.0/8","172.16.0.0/12","192.168.0.0/16","169.254.0.0/16","100.64.0.0/10"]
;

fn at(text: []const u8) net.IpAddress {
    return .{ .ip4 = net.Ip4Address.parse(text, 51_000) catch unreachable };
}

test "admission: the default networks admit an address in each range and at its edges" {
    const allowed = Allowed.fromJson(default_networks).?;

    for ([_][]const u8{
        "127.0.0.1",      "127.255.255.255", "10.0.0.0",        "10.255.255.255", "172.16.0.0",
        "172.31.255.255", "192.168.0.0",     "192.168.255.255", "169.254.0.0",    "169.254.255.255",
        "100.64.0.0",     "100.127.255.255", "192.168.1.42",
    }) |inside| {
        try testing.expect(allowed.admits(at(inside)));
    }
}

test "admission: the default networks refuse a public address and the one just past each range" {
    const allowed = Allowed.fromJson(default_networks).?;

    for ([_][]const u8{
        "8.8.8.8",        "203.0.113.7", "126.255.255.255", "128.0.0.0",   "9.255.255.255",   "11.0.0.0",
        "172.15.255.255", "172.32.0.0",  "192.167.255.255", "192.169.0.0", "169.253.255.255", "169.255.0.0",
        "100.63.255.255", "100.128.0.0",
    }) |outside| {
        try testing.expect(!allowed.admits(at(outside)));
    }
}

test "admission: a single address admits only itself" {
    const allowed = Allowed.fromJson("[\"203.0.113.7\"]").?;

    try testing.expect(allowed.admits(at("203.0.113.7")));
    try testing.expect(!allowed.admits(at("203.0.113.8")));
}

test "admission: a network written with host bits set admits the whole network" {
    const allowed = Allowed.fromJson("[\"192.168.1.5/24\"]").?;

    try testing.expect(allowed.admits(at("192.168.1.200")));
    try testing.expect(!allowed.admits(at("192.168.2.1")));
}

test "admission: a prefix of zero admits every address" {
    const allowed = Allowed.fromJson("[\"0.0.0.0/0\"]").?;

    try testing.expect(allowed.admits(at("8.8.8.8")));
    try testing.expect(allowed.admits(at("255.255.255.255")));
}

test "admission: an empty list refuses everyone" {
    const allowed = Allowed.fromJson("[]").?;

    try testing.expect(!allowed.admits(at("127.0.0.1")));
}

test "admission: refuses a list holding an entry that is not an IPv4 network" {
    for ([_][]const u8{
        "10.0.0.0/33", "10.0.0.0/",  "10.0.0.0/08", "10.0.0.0/-1", "10.0.0.0/8/8", "10.0.0",
        "010.0.0.0/8", "10.0.0.256", " 10.0.0.0/8", "::1",         "fd00::/8",     "",
    }) |entry| {
        var buffer: [64]u8 = undefined;
        const list = try std.mem.print(&buffer, "[\"10.0.0.0/8\",\"{s}\"]", .{entry});

        try testing.expectEqual(null, Allowed.fromJson(list));
    }
}

test "admission: refuses a value that is not a list of strings" {
    for ([_][]const u8{ "", "nope", "\"10.0.0.0/8\"", "[10]", "{}", "null" }) |text| {
        try testing.expectEqual(null, Allowed.fromJson(text));
    }
}

test "admission: refuses a list longer than it holds" {
    var buffer: [(max_allowed_networks + 1) * 16]u8 = undefined;
    var writer = std.Io.Writer.fixed(&buffer);

    try writer.writeByte('[');
    for (0..max_allowed_networks + 1) |index| {
        if (index != 0) try writer.writeByte(',');
        try writer.print("\"10.0.0.{d}\"", .{index});
    }
    try writer.writeByte(']');

    try testing.expectEqual(null, Allowed.fromJson(writer.buffered()));
}

test "admission: admits a v4-mapped peer by its IPv4 address and refuses any other IPv6 peer" {
    const allowed = Allowed.fromJson(default_networks).?;
    const local: net.Ip4Address = .{ .bytes = .{ 192, 168, 1, 42 }, .port = 51_000 };

    try testing.expect(allowed.admits(.{ .ip6 = .fromIp4(local) }));
    try testing.expect(!allowed.admits(.{ .ip6 = net.Ip6Address.parse("fd00::1", 51_000) catch unreachable }));
}

test "admission: keeps the networks it had when given a list it refuses" {
    try testing.expect(setAllowedNetworks("[\"10.0.0.0/8\"]"));
    defer _ = setAllowedNetworks("[\"127.0.0.0/8\"]");

    try testing.expect(!setAllowedNetworks("[\"10.0.0.0/33\"]"));

    try testing.expect(admits(at("10.1.2.3")));
    try testing.expect(!admits(at("127.0.0.1")));
}

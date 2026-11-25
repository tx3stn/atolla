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

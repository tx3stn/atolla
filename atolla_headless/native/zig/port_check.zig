const std = @import("std");

const net = std.Io.net;
const posix = std.posix;
const Threaded = std.Io.Threaded;

pub const Protocol = enum { tcp, udp };

export fn atolla_port_in_use(host: [*]const u8, host_len: usize, port: u16, udp: bool) bool {
    const address = net.IpAddress.parse(host[0..host_len], port) catch return false;
    return inUse(&address, if (udp) .udp else .tcp);
}

pub fn inUse(address: *const net.IpAddress, protocol: Protocol) bool {
    const socket_type: c_uint = switch (protocol) {
        .tcp => posix.SOCK.STREAM,
        .udp => posix.SOCK.DGRAM,
    };

    const fd = std.c.socket(Threaded.posixAddressFamily(address), socket_type, 0);
    if (fd < 0) return false;
    defer _ = std.c.close(fd);

    if (protocol == .tcp) enable(fd, posix.SO.REUSEADDR) catch return false;

    var storage: Threaded.PosixAddress = undefined;
    const len = Threaded.addressToPosix(address, &storage);

    return std.c.errno(std.c.bind(fd, &storage.any, len)) == .ADDRINUSE;
}

fn enable(fd: posix.fd_t, option: u32) !void {
    try posix.setsockopt(fd, posix.SOL.SOCKET, option, std.mem.asBytes(&@as(c_int, 1)));
}

const testing = std.testing;

fn testIo() std.Io {
    return Threaded.global_single_threaded.io();
}

fn freePort(mode: net.Socket.Mode) !u16 {
    var any: net.IpAddress = .{ .ip4 = .loopback(0) };
    var socket = try any.bind(testIo(), .{ .mode = mode });
    defer socket.close(testIo());

    return socket.address.getPort();
}

fn sharedUdpSocket(port: u16) !posix.fd_t {
    const address: net.IpAddress = .{ .ip4 = .loopback(port) };
    const fd = std.c.socket(posix.AF.INET, posix.SOCK.DGRAM, 0);
    if (fd < 0) return error.SocketFailed;
    errdefer _ = std.c.close(fd);

    try enable(fd, posix.SO.REUSEADDR);
    try enable(fd, posix.SO.REUSEPORT);

    var storage: Threaded.PosixAddress = undefined;
    const len = Threaded.addressToPosix(&address, &storage);
    if (std.c.bind(fd, &storage.any, len) != 0) return error.BindFailed;

    return fd;
}

test "port_check: a tcp port nothing holds is free" {
    const address: net.IpAddress = .{ .ip4 = .loopback(try freePort(.stream)) };

    try testing.expect(!inUse(&address, .tcp));
}

test "port_check: a tcp port a listener holds is in use, even one that lets others share it" {
    var any: net.IpAddress = .{ .ip4 = .loopback(0) };
    var listener = try any.listen(testIo(), .{ .mode = .stream, .reuse_address = true });
    defer listener.deinit(testIo());

    try testing.expect(inUse(&listener.socket.address, .tcp));
}

test "port_check: a tcp port left in TIME_WAIT by a closed listener is free" {
    var any: net.IpAddress = .{ .ip4 = .loopback(0) };
    var listener = try any.listen(testIo(), .{ .mode = .stream, .reuse_address = true });
    const address = listener.socket.address;

    var client = try address.connect(testIo(), .{ .mode = .stream });
    var accepted = try listener.accept(testIo());
    accepted.close(testIo());
    client.close(testIo());
    listener.deinit(testIo());

    try testing.expectError(error.AddressInUse, address.listen(testIo(), .{ .mode = .stream }));
    try testing.expect(!inUse(&address, .tcp));
}

test "port_check: a udp port nothing holds is free" {
    const address: net.IpAddress = .{ .ip4 = .loopback(try freePort(.dgram)) };

    try testing.expect(!inUse(&address, .udp));
}

test "port_check: a udp port a socket holds is in use, even one that lets others share it" {
    const port = try freePort(.dgram);
    const fd = try sharedUdpSocket(port);
    defer _ = std.c.close(fd);

    const address: net.IpAddress = .{ .ip4 = .loopback(port) };
    try testing.expect(inUse(&address, .udp));
}

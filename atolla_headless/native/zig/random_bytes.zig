const std = @import("std");

// init_single_threaded rather than Threaded.init: init installs process-wide SIGIO and SIGPIPE
// handlers, which a random-number call has no business doing inside a process that already has its
// own. The static instance takes a failing allocator and spawns nothing, and randomSecure needs
// neither.
export fn atolla_random_bytes(out: [*]u8, len: usize) bool {
    var threaded: std.Io.Threaded = .init_single_threaded;
    threaded.io().randomSecure(out[0..len]) catch return false;

    return true;
}

const testing = std.testing;

test "random_bytes: fills the whole buffer" {
    var buffer: [32]u8 = @splat(0);
    try testing.expect(atolla_random_bytes(&buffer, buffer.len));
    try testing.expect(!std.mem.allEqual(u8, &buffer, 0));
}

test "random_bytes: a zero length request succeeds and touches nothing" {
    const untouched: [4]u8 = @splat(7);
    var buffer = untouched;
    try testing.expect(atolla_random_bytes(&buffer, 0));
    try testing.expectEqual(untouched, buffer);
}

test "random_bytes: two draws differ" {
    var first: [32]u8 = @splat(0);
    var second: [32]u8 = @splat(0);

    try testing.expect(atolla_random_bytes(&first, first.len));
    try testing.expect(atolla_random_bytes(&second, second.len));

    try testing.expect(!std.mem.eql(u8, &first, &second));
}

test "random_bytes: fills a buffer larger than one entropy call" {
    var buffer: [4096]u8 = @splat(0);
    try testing.expect(atolla_random_bytes(&buffer, buffer.len));
    try testing.expect(!std.mem.allEqual(u8, buffer[2048..], 0));
}

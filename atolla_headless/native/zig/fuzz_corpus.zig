const std = @import("std");

/// `std.testing.Smith.slice` reads a starting input as a little-endian length, then the bytes.
pub fn seed(comptime bytes: []const u8) []const u8 {
    const encoded = comptime encoded: {
        const length: [4]u8 = @bitCast(std.mem.nativeToLittle(u32, bytes.len));

        break :encoded length ++ bytes[0..bytes.len].*;
    };

    return &encoded;
}

test "fuzz_corpus: a seed reads back through Smith.slice as its bytes" {
    var smith: std.testing.Smith = .{ .in = seed("/hello") };
    var buffer: [16]u8 = undefined;

    try std.testing.expectEqualStrings("/hello", buffer[0..smith.slice(&buffer)]);
}

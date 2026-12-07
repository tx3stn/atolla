const std = @import("std");
const audio_wire = @import("audio_wire.zig");

pub var shared: StreamKey = .{};

pub const StreamKey = struct {
    key: ?audio_wire.Key = null,
    mutex: std.Io.Mutex = .init,

    pub fn get(self: *StreamKey, io: std.Io) ?audio_wire.Key {
        self.mutex.lockUncancelable(io);
        defer self.mutex.unlock(io);

        return self.key;
    }

    pub fn replace(self: *StreamKey, io: std.Io, key: audio_wire.Key) void {
        self.mutex.lockUncancelable(io);
        defer self.mutex.unlock(io);

        if (self.key != null) self.key = key;
    }

    pub fn set(self: *StreamKey, io: std.Io, key: audio_wire.Key) void {
        self.mutex.lockUncancelable(io);
        defer self.mutex.unlock(io);

        self.key = key;
    }
};

pub fn make(io: std.Io) !audio_wire.Key {
    var bytes: [audio_wire.key_bytes / 2]u8 = undefined;
    try io.randomSecure(&bytes);

    return std.fmt.bytesToHex(bytes, .lower);
}

const testing = std.testing;

const first: audio_wire.Key = @splat('a');
const second: audio_wire.Key = @splat('b');

test "stream_key: has no key until one is set" {
    var stream_key: StreamKey = .{};

    try testing.expectEqual(null, stream_key.get(testing.io));
}

test "stream_key: gives the key it was set" {
    var stream_key: StreamKey = .{};

    stream_key.set(testing.io, first);

    try testing.expectEqual(first, stream_key.get(testing.io));
}

test "stream_key: replaces the key it holds" {
    var stream_key: StreamKey = .{};
    stream_key.set(testing.io, first);

    stream_key.replace(testing.io, second);

    try testing.expectEqual(second, stream_key.get(testing.io));
}

test "stream_key: replacing leaves it without a key when it had none" {
    var stream_key: StreamKey = .{};

    stream_key.replace(testing.io, second);

    try testing.expectEqual(null, stream_key.get(testing.io));
}

test "stream_key: makes keys of lowercase hex digits, a new one each time" {
    const made = try make(testing.io);

    for (made) |digit| {
        try testing.expect(std.ascii.isDigit(digit) or (digit >= 'a' and digit <= 'f'));
    }

    try testing.expect(!std.mem.eql(u8, &made, &(try make(testing.io))));
}

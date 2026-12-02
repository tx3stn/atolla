const std = @import("std");
const wire_crypto = @import("wire_crypto");

pub const capacity = 4096;

pub const window_ms: u64 = 30_000;

pub const Verdict = enum { fresh, stale, replayed, full };

const Entry = struct {
    expires_ms: u64,
    nonce: wire_crypto.RequestNonce,
};

pub const ReplayGuard = struct {
    boot: wire_crypto.BootId,
    entries: [capacity]Entry,
    mutex: std.Io.Mutex,
    used: usize,

    pub fn init(boot: wire_crypto.BootId) ReplayGuard {
        return .{ .boot = boot, .entries = undefined, .mutex = .init, .used = 0 };
    }

    pub fn admit(self: *ReplayGuard, io: std.Io, now_ms: u64, signature: wire_crypto.Signature) Verdict {
        if (!std.mem.eql(u8, &signature.boot, &self.boot)) return .stale;

        const expires_ms = signature.time_ms +| window_ms;
        if (expires_ms < now_ms or signature.time_ms > now_ms +| window_ms) return .stale;

        self.mutex.lockUncancelable(io);
        defer self.mutex.unlock(io);

        var kept: usize = 0;
        var seen = false;

        for (self.entries[0..self.used]) |entry| {
            if (entry.expires_ms < now_ms) continue;
            if (std.mem.eql(u8, &entry.nonce, &signature.nonce)) seen = true;

            self.entries[kept] = entry;
            kept += 1;
        }

        self.used = kept;

        if (seen) return .replayed;
        if (self.used == capacity) return .full;

        self.entries[self.used] = .{ .expires_ms = expires_ms, .nonce = signature.nonce };
        self.used += 1;

        return .fresh;
    }
};

const testing = std.testing;

const example = struct {
    const boot: wire_crypto.BootId = @splat(0xb0);
    const now_ms: u64 = 1_000_000;
};

fn signed(nonce_byte: u8, time_ms: u64) wire_crypto.Signature {
    return .{
        .body = @splat(0),
        .boot = example.boot,
        .mac = @splat(0),
        .nonce = @splat(nonce_byte),
        .time_ms = time_ms,
    };
}

fn numbered(number: usize, time_ms: u64) wire_crypto.Signature {
    var signature = signed(0, time_ms);
    std.mem.writeInt(u64, signature.nonce[0..8], number, .big);

    return signature;
}

test "replay_guard: admits a request once, and refuses it sent again" {
    var guard: ReplayGuard = .init(example.boot);
    const now = example.now_ms;

    try testing.expectEqual(.fresh, guard.admit(testing.io, now, signed(1, now)));
    try testing.expectEqual(.replayed, guard.admit(testing.io, now, signed(1, now)));
    try testing.expectEqual(.fresh, guard.admit(testing.io, now, signed(2, now)));
}

test "replay_guard: a request signed for another boot is stale" {
    var guard: ReplayGuard = .init(example.boot);
    var other = signed(1, example.now_ms);
    other.boot[0] ^= 1;

    try testing.expectEqual(.stale, guard.admit(testing.io, example.now_ms, other));
}

test "replay_guard: a request timed beyond the window either side is stale" {
    var guard: ReplayGuard = .init(example.boot);
    const now = example.now_ms;

    try testing.expectEqual(.stale, guard.admit(testing.io, now, signed(1, now - window_ms - 1)));
    try testing.expectEqual(.stale, guard.admit(testing.io, now, signed(2, now + window_ms + 1)));
    try testing.expectEqual(.fresh, guard.admit(testing.io, now, signed(3, now - window_ms)));
    try testing.expectEqual(.fresh, guard.admit(testing.io, now, signed(4, now + window_ms)));
}

test "replay_guard: a time at the very top of the clock is stale, not an overflow" {
    var guard: ReplayGuard = .init(example.boot);

    try testing.expectEqual(.stale, guard.admit(testing.io, example.now_ms, signed(1, std.math.maxInt(u64))));
}

test "replay_guard: remembers a nonce for as long as its request could still pass the time check" {
    var guard: ReplayGuard = .init(example.boot);
    const now = example.now_ms;
    _ = guard.admit(testing.io, now, signed(1, now));

    try testing.expectEqual(.replayed, guard.admit(testing.io, now + window_ms, signed(1, now)));
    try testing.expectEqual(.stale, guard.admit(testing.io, now + window_ms + 1, signed(1, now)));
}

test "replay_guard: a future-dated request is remembered until its own time passes the window" {
    var guard: ReplayGuard = .init(example.boot);
    const ahead = example.now_ms + window_ms;
    _ = guard.admit(testing.io, example.now_ms, signed(1, ahead));

    try testing.expectEqual(.replayed, guard.admit(testing.io, ahead + window_ms, signed(1, ahead)));
}

test "replay_guard: is full once every entry is still live, and has room again once they expire" {
    var guard: ReplayGuard = .init(example.boot);
    const now = example.now_ms;

    for (0..capacity) |number| {
        try testing.expectEqual(.fresh, guard.admit(testing.io, now, numbered(number, now)));
    }

    try testing.expectEqual(.full, guard.admit(testing.io, now, numbered(capacity, now)));

    const later = now + 2 * window_ms + 1;
    try testing.expectEqual(.fresh, guard.admit(testing.io, later, numbered(capacity, later)));
}

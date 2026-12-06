// POST /pair and POST /pair/confirm

const std = @import("std");
const wire_crypto = @import("wire_crypto");
const credentials = @import("credentials.zig");
const hello = @import("hello.zig");
const problem = @import("problem.zig");
const rate_limit = @import("rate_limit.zig");

pub const max_body_bytes = 4 * 1024;

const max_id_bytes = credentials.max_controller_id_bytes;
const max_name_bytes = credentials.max_controller_name_bytes;

const pending_capacity = rate_limit.lockout_failures;
const pending_lifetime_ms: i64 = 60_000;

pub const Controller = struct {
    id_buffer: [max_id_bytes]u8,
    id_len: usize,
    name_buffer: [max_name_bytes]u8,
    name_len: usize,

    pub fn id(self: *const Controller) []const u8 {
        return self.id_buffer[0..self.id_len];
    }

    pub fn name(self: *const Controller) []const u8 {
        return self.name_buffer[0..self.name_len];
    }
};

pub const Paired = struct {
    confirmation: wire_crypto.Confirmation,
    controller: Controller,
    token: wire_crypto.Token,
};

pub const Started = union(enum) {
    problem: problem.Problem,
    share: wire_crypto.Share,
};

pub const Confirmed = union(enum) {
    paired: Paired,
    problem: problem.Problem,
};

pub const StartRequest = struct {
    controller_id: []const u8,
    controller_name: []const u8,
    session_id: wire_crypto.SessionId,
    share: wire_crypto.Share,
};

pub const ConfirmRequest = struct {
    confirmation: wire_crypto.Confirmation,
    session_id: wire_crypto.SessionId,
};

pub const ParseError = error{Malformed};

pub const SetPathError = error{PathTooLong};

const Pending = struct {
    controller: Controller,
    expires_ms: i64,
    keys: wire_crypto.PairingKeys,
    peer: rate_limit.Key,
    session_id: wire_crypto.SessionId,
};

pub const Gate = struct {
    limiter: rate_limit.Limiter = .empty,
    mutex: std.Io.Mutex = .init,
    pending: [pending_capacity]?Pending = @splat(null),

    pub const Held = struct {
        gate: *Gate,
        io: std.Io,

        pub fn release(self: Held) void {
            self.gate.mutex.unlock(self.io);
        }
    };

    pub fn acquire(self: *Gate, io: std.Io) Held {
        self.mutex.lockUncancelable(io);

        return .{ .gate = self, .io = io };
    }

    fn pendingFor(self: *Gate, now_ms: i64, peer: rate_limit.Key, session_id: wire_crypto.SessionId) ?*?Pending {
        for (&self.pending) |*slot| {
            const entry = slot.* orelse continue;

            if (entry.peer != peer) continue;
            if (entry.expires_ms <= now_ms) continue;
            if (!std.mem.eql(u8, &entry.session_id, &session_id)) continue;

            return slot;
        }

        return null;
    }

    fn slotFor(self: *Gate, now_ms: i64, peer: rate_limit.Key) *?Pending {
        for (&self.pending) |*slot| {
            const entry = slot.* orelse continue;
            if (entry.peer == peer) return slot;
        }

        for (&self.pending) |*slot| {
            const entry = slot.* orelse return slot;
            if (entry.expires_ms <= now_ms) return slot;
        }

        var oldest = &self.pending[0];
        for (&self.pending) |*slot| {
            if (slot.*.?.expires_ms < oldest.*.?.expires_ms) oldest = slot;
        }

        return oldest;
    }
};

var code_path: [std.Io.Dir.max_path_bytes]u8 = undefined;
var code_path_len: usize = 0;

pub fn setCodePath(path: []const u8) SetPathError!void {
    if (path.len > code_path.len) return error.PathTooLong;

    @memcpy(code_path[0..path.len], path);
    code_path_len = path.len;
}

pub fn confirm(held: Gate.Held, now_ms: i64, key: rate_limit.Key, body: []const u8) Confirmed {
    var scratch: [max_body_bytes]u8 = undefined;
    const request = parseConfirm(&scratch, body) catch return .{ .problem = problem.malformed_body };

    const slot = held.gate.pendingFor(now_ms, key, request.session_id) orelse
        return .{ .problem = problem.pairing_unknown };
    const entry = slot.*.?;
    slot.* = null;

    const expected = entry.keys.initiator_confirmation;
    if (!std.crypto.timing_safe.eql(wire_crypto.Confirmation, expected, request.confirmation)) {
        return .{ .problem = problem.invalid_pairing_code };
    }

    held.gate.limiter.record(now_ms, key, .success);

    return .{ .paired = .{
        .confirmation = entry.keys.responder_confirmation,
        .controller = entry.controller,
        .token = entry.keys.token,
    } };
}

pub fn start(held: Gate.Held, now_ms: i64, key: rate_limit.Key, body: []const u8) Started {
    const limiter = &held.gate.limiter;

    switch (limiter.check(now_ms, key)) {
        .allow => {},
        .deny_seconds => |seconds| return .{ .problem = problem.tooManyAttempts(seconds) },
        .locked => return .{ .problem = problem.pairing_locked },
    }

    var scratch: [max_body_bytes]u8 = undefined;
    const request = parseStart(&scratch, body) catch {
        limiter.record(now_ms, key, .{ .failure = .key });
        return .{ .problem = problem.malformed_body };
    };

    limiter.record(now_ms, key, .{ .failure = .key_and_lockout });

    const code = credentials.read(held.io, code_path[0..code_path_len]) orelse
        return .{ .problem = problem.invalid_pairing_code };

    var hello_scratch: [hello.max_body_bytes]u8 = undefined;
    const player_id = hello.playerId(&hello_scratch) orelse return .{ .problem = problem.unavailable };

    const secret = wire_crypto.randomPairingSecret(held.io) catch return .{ .problem = problem.internal };
    const identities = [_][]const u8{ request.controller_id, request.controller_name, player_id };
    const share = wire_crypto.pairingShare(secret, &code, &identities, &request.session_id) catch
        return .{ .problem = problem.internal };
    const keys = wire_crypto.responderKeys(secret, &request.session_id, request.share, share) catch
        return .{ .problem = problem.malformed_body };

    var controller: Controller = .{
        .id_buffer = undefined,
        .id_len = request.controller_id.len,
        .name_buffer = undefined,
        .name_len = request.controller_name.len,
    };
    @memcpy(controller.id_buffer[0..controller.id_len], request.controller_id);
    @memcpy(controller.name_buffer[0..controller.name_len], request.controller_name);

    held.gate.slotFor(now_ms, key).* = .{
        .controller = controller,
        .expires_ms = now_ms + pending_lifetime_ms,
        .keys = keys,
        .peer = key,
        .session_id = request.session_id,
    };

    return .{ .share = share };
}

/// The returned strings point into `body`, or into `scratch` for a string that had to be
/// unescaped, and live as long as those buffers do.
pub fn parseStart(scratch: []u8, body: []const u8) ParseError!StartRequest {
    const Body = struct {
        controllerId: []const u8,
        controllerName: []const u8,
        sessionId: []const u8,
        share: []const u8,
    };

    // Bounded rather than the heap, so an oversized body is a parse error instead of an
    // allocation failure on a Pi Zero.
    var fixed: std.heap.FixedBufferAllocator = .init(scratch);

    // The version header gates compatibility, so a v1 daemon must not refuse a body that a later
    // client added a field to.
    const parsed = std.json.parseFromSliceLeaky(Body, fixed.allocator(), body, .{
        .allocate = .alloc_if_needed,
        .ignore_unknown_fields = true,
    }) catch return error.Malformed;

    if (parsed.controllerId.len == 0 or parsed.controllerId.len > max_id_bytes) return error.Malformed;
    if (parsed.controllerName.len > max_name_bytes) return error.Malformed;

    for (parsed.controllerId) |byte| {
        if (!std.ascii.isPrint(byte)) return error.Malformed;
    }

    if (hasControlCharacter(parsed.controllerName)) return error.Malformed;

    return .{
        .controller_id = parsed.controllerId,
        .controller_name = parsed.controllerName,
        .session_id = decodeHex(wire_crypto.SessionId, parsed.sessionId) orelse return error.Malformed,
        .share = decodeHex(wire_crypto.Share, parsed.share) orelse return error.Malformed,
    };
}

pub fn parseConfirm(scratch: []u8, body: []const u8) ParseError!ConfirmRequest {
    const Body = struct {
        confirmation: []const u8,
        sessionId: []const u8,
    };

    var fixed: std.heap.FixedBufferAllocator = .init(scratch);

    const parsed = std.json.parseFromSliceLeaky(Body, fixed.allocator(), body, .{
        .allocate = .alloc_if_needed,
        .ignore_unknown_fields = true,
    }) catch return error.Malformed;

    return .{
        .confirmation = decodeHex(wire_crypto.Confirmation, parsed.confirmation) orelse return error.Malformed,
        .session_id = decodeHex(wire_crypto.SessionId, parsed.sessionId) orelse return error.Malformed,
    };
}

fn decodeHex(comptime Bytes: type, text: []const u8) ?Bytes {
    var bytes: Bytes = undefined;
    if (text.len != 2 * bytes.len) return null;

    _ = std.fmt.hexToBytes(&bytes, text) catch return null;

    return bytes;
}

fn hasControlCharacter(text: []const u8) bool {
    var codepoints = (std.unicode.Utf8View.init(text) catch return true).iterator();

    while (codepoints.nextCodepoint()) |codepoint| {
        if (codepoint < 0x20 or (codepoint >= 0x7f and codepoint <= 0x9f)) return true;
    }

    return false;
}

const testing = std.testing;
const fuzz_corpus = @import("fuzz_corpus.zig");

const example = struct {
    const code = "19524002";
    const controller_id = "controller-1";
    const controller_name = "Lounge tablet";
    const hello_body = "{\"id\":\"kitchen\",\"name\":\"Kitchen\"}";
    const player_id = "kitchen";
    const session_id: wire_crypto.SessionId = @splat(0x5a);
    const identities = [_][]const u8{ controller_id, controller_name, player_id };
};

const minimal_start =
    \\{"controllerId":"controller-1","controllerName":"Lounge tablet",
    \\ "sessionId":"5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a",
    \\ "share":"e2f2ae0a6abc4e71a884a961c500515f58e30b6aa582dd8db6a65945e08d2d76"}
;

const minimal_confirm =
    \\{"confirmation":"00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000",
    \\ "sessionId":"5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a"}
;

const Attempt = struct {
    secret: wire_crypto.PairingSecret,
    session_id: wire_crypto.SessionId,
    share: wire_crypto.Share,

    fn begin(code: []const u8, session_id: wire_crypto.SessionId) !Attempt {
        const secret = try wire_crypto.randomPairingSecret(testing.io);

        return .{
            .secret = secret,
            .session_id = session_id,
            .share = try wire_crypto.pairingShare(secret, code, &example.identities, &session_id),
        };
    }

    fn startBody(self: Attempt, buffer: []u8) ![]const u8 {
        return std.mem.print(
            buffer,
            "{{\"controllerId\":\"{s}\",\"controllerName\":\"{s}\",\"sessionId\":\"{s}\",\"share\":\"{s}\"}}",
            .{
                example.controller_id,
                example.controller_name,
                &std.fmt.bytesToHex(self.session_id, .lower),
                &std.fmt.bytesToHex(self.share, .lower),
            },
        );
    }

    fn keys(self: Attempt, responder_share: wire_crypto.Share) !wire_crypto.PairingKeys {
        return wire_crypto.initiatorKeys(self.secret, &self.session_id, self.share, responder_share);
    }

    fn confirmBody(self: Attempt, buffer: []u8, responder_share: wire_crypto.Share) ![]const u8 {
        const derived = try self.keys(responder_share);

        return std.mem.print(buffer, "{{\"confirmation\":\"{s}\",\"sessionId\":\"{s}\"}}", .{
            &std.fmt.bytesToHex(derived.initiator_confirmation, .lower),
            &std.fmt.bytesToHex(self.session_id, .lower),
        });
    }
};

const unprovisioned = "/nonexistent/atolla/pairing";

const caller: rate_limit.Key = 0x0a00_0001;
const stranger: rate_limit.Key = 0x0a00_0002;

fn provision(tmp: *testing.TmpDir, buffer: []u8, code: []const u8) !void {
    try tmp.dir.writeFile(testing.io, .{ .sub_path = "pairing", .data = code });

    try setCodePath(try std.mem.print(buffer, ".zig-cache/tmp/{s}/pairing", .{tmp.sub_path}));
    try hello.set(example.hello_body);
}

fn unprovision() void {
    setCodePath(unprovisioned) catch unreachable;
    hello.set("") catch unreachable;
}

fn startShare(held: Gate.Held, now_ms: i64, key: rate_limit.Key, attempt: Attempt) !wire_crypto.Share {
    var buffer: [max_body_bytes]u8 = undefined;
    const started = start(held, now_ms, key, try attempt.startBody(&buffer));

    if (started != .share) return error.TestUnexpectedResult;

    return started.share;
}

fn confirmWith(
    held: Gate.Held,
    now_ms: i64,
    key: rate_limit.Key,
    attempt: Attempt,
    responder_share: wire_crypto.Share,
) !Confirmed {
    var buffer: [max_body_bytes]u8 = undefined;

    return confirm(held, now_ms, key, try attempt.confirmBody(&buffer, responder_share));
}

test "pair: fuzz any start body" {
    try testing.fuzz({}, readsAnyStartBody, .{ .corpus = &.{
        fuzz_corpus.seed(minimal_start),
    } });
}

fn readsAnyStartBody(_: void, smith: *testing.Smith) !void {
    var buffer: [max_body_bytes]u8 = undefined;
    const body = buffer[0..smith.slice(&buffer)];
    var scratch: [max_body_bytes]u8 = undefined;

    _ = parseStart(&scratch, body) catch return;
}

test "pair: fuzz any confirm body" {
    try testing.fuzz({}, readsAnyConfirmBody, .{ .corpus = &.{
        fuzz_corpus.seed(minimal_confirm),
    } });
}

fn readsAnyConfirmBody(_: void, smith: *testing.Smith) !void {
    var buffer: [max_body_bytes]u8 = undefined;
    const body = buffer[0..smith.slice(&buffer)];
    var scratch: [max_body_bytes]u8 = undefined;

    _ = parseConfirm(&scratch, body) catch return;
}

test "pair: reads the fields a controller starts with" {
    var scratch: [max_body_bytes]u8 = undefined;
    const request = try parseStart(&scratch, minimal_start);

    try testing.expectEqualStrings(example.controller_id, request.controller_id);
    try testing.expectEqualStrings(example.controller_name, request.controller_name);
    try testing.expectEqual(example.session_id, request.session_id);
}

test "pair: reads the fields a controller confirms with" {
    var scratch: [max_body_bytes]u8 = undefined;
    const request = try parseConfirm(&scratch, minimal_confirm);

    try testing.expectEqual(example.session_id, request.session_id);
    try testing.expectEqual(@as(wire_crypto.Confirmation, @splat(0)), request.confirmation);
}

test "pair: refuses a body that is not JSON at all" {
    var scratch: [max_body_bytes]u8 = undefined;

    for ([_][]const u8{ "", "{", "not json", "[]", "null" }) |body| {
        try testing.expectError(error.Malformed, parseStart(&scratch, body));
        try testing.expectError(error.Malformed, parseConfirm(&scratch, body));
    }
}

test "pair: refuses a body missing a field it needs" {
    var scratch: [max_body_bytes]u8 = undefined;

    try testing.expectError(error.Malformed, parseStart(&scratch,
        \\{"controllerId":"controller-1","controllerName":"Lounge tablet"}
    ));
    try testing.expectError(error.Malformed, parseConfirm(&scratch,
        \\{"sessionId":"5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a"}
    ));
}

test "pair: refuses a session id, share or confirmation of the wrong length" {
    var scratch: [max_body_bytes]u8 = undefined;

    try testing.expectError(error.Malformed, parseStart(&scratch,
        \\{"controllerId":"c","controllerName":"L","sessionId":"5a5a",
        \\ "share":"e2f2ae0a6abc4e71a884a961c500515f58e30b6aa582dd8db6a65945e08d2d76"}
    ));
    try testing.expectError(error.Malformed, parseStart(&scratch,
        \\{"controllerId":"c","controllerName":"L","sessionId":"5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a",
        \\ "share":"e2f2"}
    ));
    try testing.expectError(error.Malformed, parseConfirm(&scratch,
        \\{"confirmation":"00","sessionId":"5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a"}
    ));
}

test "pair: refuses a share that is not hex" {
    var scratch: [max_body_bytes]u8 = undefined;

    try testing.expectError(error.Malformed, parseStart(&scratch,
        \\{"controllerId":"c","controllerName":"L","sessionId":"5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a",
        \\ "share":"zzf2ae0a6abc4e71a884a961c500515f58e30b6aa582dd8db6a65945e08d2d76"}
    ));
}

test "pair: ignores a field it does not know" {
    var scratch: [max_body_bytes]u8 = undefined;
    const request = try parseConfirm(&scratch,
        \\{"confirmation":"00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000",
        \\ "sessionId":"5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a","futureThing":{"a":[1,2]}}
    );

    try testing.expectEqual(example.session_id, request.session_id);
}

test "pair: refuses an empty controller id" {
    var scratch: [max_body_bytes]u8 = undefined;

    try testing.expectError(error.Malformed, parseStart(&scratch,
        \\{"controllerId":"","controllerName":"L","sessionId":"5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a",
        \\ "share":"e2f2ae0a6abc4e71a884a961c500515f58e30b6aa582dd8db6a65945e08d2d76"}
    ));
}

test "pair: refuses a controller name longer than its cap" {
    var scratch: [max_body_bytes]u8 = undefined;
    var buffer: [max_body_bytes]u8 = undefined;
    const oversized: [max_name_bytes + 1]u8 = @splat('n');
    const long = try std.mem.print(
        &buffer,
        "{{\"controllerId\":\"c\",\"controllerName\":\"{s}\",\"sessionId\":\"{s}\",\"share\":\"{s}\"}}",
        .{ &oversized, "5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a", "e2f2ae0a6abc4e71a884a961c500515f58e30b6aa582dd8db6a65945e08d2d76" },
    );

    try testing.expectError(error.Malformed, parseStart(&scratch, long));
}

test "pair: refuses a controller id that is not printable ascii" {
    var scratch: [max_body_bytes]u8 = undefined;

    try testing.expectError(error.Malformed, parseStart(&scratch,
        \\{"controllerId":"controller\u001b","controllerName":"L","sessionId":"5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a",
        \\ "share":"e2f2ae0a6abc4e71a884a961c500515f58e30b6aa582dd8db6a65945e08d2d76"}
    ));
    try testing.expectError(error.Malformed, parseStart(&scratch,
        \\{"controllerId":"caf\u00e9","controllerName":"L","sessionId":"5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a",
        \\ "share":"e2f2ae0a6abc4e71a884a961c500515f58e30b6aa582dd8db6a65945e08d2d76"}
    ));
}

test "pair: refuses a controller name carrying a control character" {
    var scratch: [max_body_bytes]u8 = undefined;

    for ([_][]const u8{ "\\u001b[2Kkitchen", "tab\\there", "delete\\u007f", "csi\\u009b2K" }) |name| {
        var buffer: [max_body_bytes]u8 = undefined;
        const body = try std.mem.print(
            &buffer,
            "{{\"controllerId\":\"c\",\"controllerName\":\"{s}\",\"sessionId\":\"{s}\",\"share\":\"{s}\"}}",
            .{ name, "5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a", "e2f2ae0a6abc4e71a884a961c500515f58e30b6aa582dd8db6a65945e08d2d76" },
        );

        try testing.expectError(error.Malformed, parseStart(&scratch, body));
    }
}

test "pair: accepts a controller name with letters beyond ascii" {
    var scratch: [max_body_bytes]u8 = undefined;
    const request = try parseStart(&scratch,
        \\{"controllerId":"c","controllerName":"caf\u00e9 tablet","sessionId":"5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a",
        \\ "share":"e2f2ae0a6abc4e71a884a961c500515f58e30b6aa582dd8db6a65945e08d2d76"}
    );

    try testing.expectEqualStrings("café tablet", request.controller_name);
}

test "pair: refuses a body large enough to exhaust its scratch" {
    var scratch: [max_body_bytes]u8 = undefined;
    var buffer: [max_body_bytes]u8 = undefined;
    @memset(&buffer, 'x');
    buffer[0] = '{';

    try testing.expectError(error.Malformed, parseStart(&scratch, &buffer));
    try testing.expectError(error.Malformed, parseConfirm(&scratch, &buffer));
}

test "pair: the controller and the player derive the same token from the same code" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var path: [std.Io.Dir.max_path_bytes]u8 = undefined;
    try provision(&tmp, &path, example.code);
    defer unprovision();

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    const attempt = try Attempt.begin(example.code, example.session_id);
    const responder_share = try startShare(held, 0, caller, attempt);
    const confirmed = try confirmWith(held, 0, caller, attempt, responder_share);
    const expected = try attempt.keys(responder_share);

    try testing.expectEqual(expected.token, confirmed.paired.token);
    try testing.expectEqual(expected.responder_confirmation, confirmed.paired.confirmation);
    try testing.expectEqualStrings(example.controller_id, confirmed.paired.controller.id());
    try testing.expectEqualStrings(example.controller_name, confirmed.paired.controller.name());
}

test "pair: accepts a code file written with spaces in it" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var path: [std.Io.Dir.max_path_bytes]u8 = undefined;
    try provision(&tmp, &path, "1952 4002\n");
    defer unprovision();

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    const attempt = try Attempt.begin(example.code, example.session_id);
    const responder_share = try startShare(held, 0, caller, attempt);

    try testing.expect(try confirmWith(held, 0, caller, attempt, responder_share) == .paired);
}

test "pair: refuses the confirmation of a controller holding another code" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var path: [std.Io.Dir.max_path_bytes]u8 = undefined;
    try provision(&tmp, &path, example.code);
    defer unprovision();

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    const attempt = try Attempt.begin("00000000", example.session_id);
    const responder_share = try startShare(held, 0, caller, attempt);
    const confirmed = try confirmWith(held, 0, caller, attempt, responder_share);

    try testing.expectEqualStrings("invalid_pairing_code", confirmed.problem.code);
    try testing.expectEqual(401, confirmed.problem.status);
}

test "pair: a refused confirmation spends the pairing it was for" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var path: [std.Io.Dir.max_path_bytes]u8 = undefined;
    try provision(&tmp, &path, example.code);
    defer unprovision();

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    const attempt = try Attempt.begin(example.code, example.session_id);
    const responder_share = try startShare(held, 0, caller, attempt);
    var buffer: [max_body_bytes]u8 = undefined;
    _ = confirm(held, 0, caller, try std.mem.print(&buffer, "{{\"confirmation\":\"{s}\",\"sessionId\":\"{s}\"}}", .{
        &std.fmt.bytesToHex(@as(wire_crypto.Confirmation, @splat(0)), .lower),
        &std.fmt.bytesToHex(example.session_id, .lower),
    }));

    const retried = try confirmWith(held, 0, caller, attempt, responder_share);

    try testing.expectEqualStrings("pairing_unknown", retried.problem.code);
}

test "pair: refuses to confirm a session it never started" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var path: [std.Io.Dir.max_path_bytes]u8 = undefined;
    try provision(&tmp, &path, example.code);
    defer unprovision();

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    const confirmed = confirm(held, 0, caller, minimal_confirm);

    try testing.expectEqualStrings("pairing_unknown", confirmed.problem.code);
    try testing.expectEqual(409, confirmed.problem.status);
}

test "pair: refuses to confirm a session after a minute" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var path: [std.Io.Dir.max_path_bytes]u8 = undefined;
    try provision(&tmp, &path, example.code);
    defer unprovision();

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    const attempt = try Attempt.begin(example.code, example.session_id);
    const responder_share = try startShare(held, 0, caller, attempt);

    try testing.expectEqualStrings(
        "pairing_unknown",
        (try confirmWith(held, pending_lifetime_ms, caller, attempt, responder_share)).problem.code,
    );
}

test "pair: a confirmation from another address leaves the pairing for its controller" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var path: [std.Io.Dir.max_path_bytes]u8 = undefined;
    try provision(&tmp, &path, example.code);
    defer unprovision();

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    const attempt = try Attempt.begin(example.code, example.session_id);
    const responder_share = try startShare(held, 0, caller, attempt);

    const intercepted = try confirmWith(held, 0, stranger, attempt, responder_share);
    try testing.expectEqualStrings("pairing_unknown", intercepted.problem.code);

    try testing.expect(try confirmWith(held, 0, caller, attempt, responder_share) == .paired);
}

test "pair: a new start from the same address replaces its pairing" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var path: [std.Io.Dir.max_path_bytes]u8 = undefined;
    try provision(&tmp, &path, example.code);
    defer unprovision();

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    const first = try Attempt.begin(example.code, @splat(0x01));
    const first_share = try startShare(held, 0, caller, first);
    const second = try Attempt.begin(example.code, @splat(0x02));
    const second_share = try startShare(held, 0, caller, second);

    try testing.expectEqualStrings(
        "pairing_unknown",
        (try confirmWith(held, 0, caller, first, first_share)).problem.code,
    );
    try testing.expect(try confirmWith(held, 0, caller, second, second_share) == .paired);
}

test "pair: makes room for a new pairing by dropping the oldest" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var path: [std.Io.Dir.max_path_bytes]u8 = undefined;
    try provision(&tmp, &path, example.code);
    defer unprovision();

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    var attempts: [pending_capacity + 1]Attempt = undefined;
    var shares: [pending_capacity + 1]wire_crypto.Share = undefined;

    for (0..pending_capacity - 1) |index| {
        attempts[index] = try Attempt.begin(example.code, @splat(@intCast(index)));
        shares[index] = try startShare(held, @intCast(index), @intCast(index), attempts[index]);
    }

    const cleared = try Attempt.begin(example.code, @splat(0xff));
    const cleared_share = try startShare(held, pending_capacity, 0xff, cleared);
    try testing.expect(try confirmWith(held, pending_capacity, 0xff, cleared, cleared_share) == .paired);

    for (pending_capacity - 1..pending_capacity + 1) |index| {
        attempts[index] = try Attempt.begin(example.code, @splat(@intCast(index)));
        shares[index] = try startShare(held, pending_capacity + @as(i64, @intCast(index)), @intCast(index), attempts[index]);
    }

    try testing.expectEqualStrings(
        "pairing_unknown",
        (try confirmWith(held, 2 * pending_capacity, 0, attempts[0], shares[0])).problem.code,
    );
    try testing.expect(try confirmWith(held, 2 * pending_capacity, 1, attempts[1], shares[1]) == .paired);
}

test "pair: refuses a share that is not a point on the curve" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var path: [std.Io.Dir.max_path_bytes]u8 = undefined;
    try provision(&tmp, &path, example.code);
    defer unprovision();

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    var attempt = try Attempt.begin(example.code, example.session_id);
    attempt.share = @splat(0);
    var buffer: [max_body_bytes]u8 = undefined;

    const started = start(held, 0, caller, try attempt.startBody(&buffer));

    try testing.expectEqualStrings("malformed_body", started.problem.code);
}

test "pair: refuses every start while no code is provisioned" {
    unprovision();
    try hello.set(example.hello_body);
    defer unprovision();

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    const started = start(held, 0, caller, minimal_start);

    try testing.expectEqualStrings("invalid_pairing_code", started.problem.code);
    try testing.expectEqual(401, started.problem.status);
}

test "pair: refuses a code file a person could have typed by hand" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var path: [std.Io.Dir.max_path_bytes]u8 = undefined;
    try provision(&tmp, &path, "password");
    defer unprovision();

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    try testing.expectEqualStrings("invalid_pairing_code", start(held, 0, caller, minimal_start).problem.code);
}

test "pair: is unavailable until the player knows its own id" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var path: [std.Io.Dir.max_path_bytes]u8 = undefined;
    try provision(&tmp, &path, example.code);
    defer unprovision();
    try hello.set("{}");

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    try testing.expectEqualStrings("unavailable", start(held, 0, caller, minimal_start).problem.code);
}

test "pair: refuses a body it cannot parse without consulting the code" {
    unprovision();

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    try testing.expectEqualStrings("malformed_body", start(held, 0, caller, "nope").problem.code);
    try testing.expectEqualStrings("malformed_body", confirm(held, 0, caller, "nope").problem.code);
}

test "pair: locks pairing after ten starts without a success" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var path: [std.Io.Dir.max_path_bytes]u8 = undefined;
    try provision(&tmp, &path, example.code);
    defer unprovision();

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    for (0..rate_limit.lockout_failures) |index| {
        try testing.expect(start(held, 0, @intCast(index), minimal_start) == .share);
    }

    const locked = start(held, std.math.maxInt(i64), caller, minimal_start);

    try testing.expectEqualStrings("pairing_locked", locked.problem.code);
    try testing.expectEqual(423, locked.problem.status);
}

test "pair: a locked player still confirms a pairing started before the lock" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var path: [std.Io.Dir.max_path_bytes]u8 = undefined;
    try provision(&tmp, &path, example.code);
    defer unprovision();

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    const attempt = try Attempt.begin(example.code, example.session_id);
    const responder_share = try startShare(held, 0, caller, attempt);

    for (1..rate_limit.lockout_failures) |index| _ = start(held, 0, @intCast(index), minimal_start);

    try testing.expect(try confirmWith(held, 0, caller, attempt, responder_share) == .paired);
}

test "pair: a successful pairing starts the lockout count again" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var path: [std.Io.Dir.max_path_bytes]u8 = undefined;
    try provision(&tmp, &path, example.code);
    defer unprovision();

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    for (1..rate_limit.lockout_failures) |index| _ = start(held, 0, @intCast(index), minimal_start);

    const attempt = try Attempt.begin(example.code, example.session_id);
    const responder_share = try startShare(held, 0, caller, attempt);
    _ = try confirmWith(held, 0, caller, attempt, responder_share);

    for (1..rate_limit.lockout_failures) |index| _ = start(held, 0, @intCast(index), minimal_start);

    try testing.expect(start(held, 0, caller, minimal_start) == .share);
}

test "pair: a malformed start does not count towards the lockout" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var path: [std.Io.Dir.max_path_bytes]u8 = undefined;
    try provision(&tmp, &path, example.code);
    defer unprovision();

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    for (0..20) |index| _ = start(held, 0, @intCast(index), "nope");

    try testing.expect(start(held, 0, caller, minimal_start) == .share);
}

test "pair: throttles once an address has spent its free attempts" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var path: [std.Io.Dir.max_path_bytes]u8 = undefined;
    try provision(&tmp, &path, example.code);
    defer unprovision();

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    for (0..3) |_| try testing.expect(start(held, 0, caller, minimal_start) == .share);

    const throttled = start(held, 0, caller, minimal_start).problem;

    try testing.expectEqualStrings("too_many_attempts", throttled.code);
    try testing.expectEqual(429, throttled.status);
    try testing.expectEqual(1, throttled.retryAfterSeconds);
}

test "pair: refuses a path too long to hold" {
    const oversized: [std.Io.Dir.max_path_bytes + 1]u8 = @splat('x');

    try testing.expectError(error.PathTooLong, setCodePath(&oversized));
}

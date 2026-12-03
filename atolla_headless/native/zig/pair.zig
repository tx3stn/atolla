// POST /pair

const std = @import("std");
const credentials = @import("credentials.zig");
const media_server = @import("media_server.zig");
const problem = @import("problem.zig");
const rate_limit = @import("rate_limit.zig");

pub const max_body_bytes = 4 * 1024;

const max_code_bytes = 32;
const max_id_bytes = 64;
const max_name_bytes = 128;

pub const Body = struct {
    code: []const u8,
    controllerId: []const u8,
    controllerName: []const u8,
    mediaServer: ?media_server.MediaServer = null,
};

pub const Outcome = union(enum) {
    problem: problem.Problem,
    cross,
};

pub const ParseError = error{Malformed};

pub const SetPathError = error{PathTooLong};

pub const Gate = struct {
    limiter: rate_limit.Limiter = .empty,
    mutex: std.Io.Mutex = .init,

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
};

var code_path: [std.Io.Dir.max_path_bytes]u8 = undefined;
var code_path_len: usize = 0;

pub fn setCodePath(path: []const u8) SetPathError!void {
    if (path.len > code_path.len) return error.PathTooLong;

    @memcpy(code_path[0..path.len], path);
    code_path_len = path.len;
}

pub fn handle(held: Gate.Held, now_ms: i64, key: rate_limit.Key, body: []const u8) Outcome {
    const limiter = &held.gate.limiter;

    switch (limiter.check(now_ms, key)) {
        .allow => {},
        .deny_seconds => |seconds| return .{ .problem = problem.tooManyAttempts(seconds) },
        .locked => return .{ .problem = problem.pairing_locked },
    }

    var scratch: [max_body_bytes]u8 = undefined;

    const parsed = parse(&scratch, body) catch {
        limiter.record(now_ms, key, .{ .failure = .key });
        return .{ .problem = problem.malformed_body };
    };

    const authorised = if (credentials.read(held.io, code_path[0..code_path_len])) |stored|
        credentials.matches(parsed.code, stored)
    else
        false;

    if (!authorised) {
        limiter.record(now_ms, key, .{ .failure = .key_and_lockout });
        return .{ .problem = problem.invalid_pairing_code };
    }

    limiter.record(now_ms, key, .success);

    return .cross;
}

/// The returned strings point into `body`, or into `scratch` for a string that had to be
/// unescaped, and live as long as those buffers do.
pub fn parse(scratch: []u8, body: []const u8) ParseError!Body {
    // Bounded rather than the heap, so an oversized body is a parse error instead of an
    // allocation failure on a Pi Zero.
    var fixed: std.heap.FixedBufferAllocator = .init(scratch);

    // The version header gates compatibility, so a v1 daemon must not refuse a body that a later
    // client added a field to.
    const parsed = std.json.parseFromSliceLeaky(Body, fixed.allocator(), body, .{
        .allocate = .alloc_if_needed,
        .ignore_unknown_fields = true,
    }) catch return error.Malformed;

    if (parsed.code.len == 0 or parsed.code.len > max_code_bytes) return error.Malformed;
    if (parsed.controllerId.len == 0 or parsed.controllerId.len > max_id_bytes) return error.Malformed;
    if (parsed.controllerName.len > max_name_bytes) return error.Malformed;

    for (parsed.controllerId) |byte| {
        if (!std.ascii.isPrint(byte)) return error.Malformed;
    }

    if (hasControlCharacter(parsed.controllerName)) return error.Malformed;

    if (parsed.mediaServer) |provisioning| {
        media_server.validate(provisioning) catch return error.Malformed;
    }

    return parsed;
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

const minimal =
    \\{"code":"19524002","controllerId":"phone-1","controllerName":"phone"}
;

const wrong_code =
    \\{"code":"00000000","controllerId":"phone-1","controllerName":"Phone"}
;

const escaped_code =
    \\{"code":"1952400\u0032","controllerId":"phone-1","controllerName":"Phone"}
;

const letters_code =
    \\{"code":"password","controllerId":"phone-1","controllerName":"Phone"}
;

const provisioned =
    \\{"code":"19524002","controllerId":"phone-1","controllerName":"Phone",
    \\ "mediaServer":{"baseUrl":"http://jellyfin.local:8096","userId":"u1",
    \\ "accessToken":"tok","deviceId":"d1","serverId":"s1"}}
;

test "pair: fuzz any pairing body" {
    try testing.fuzz({}, readsAnyPairBody, .{ .corpus = &.{
        fuzz_corpus.seed(minimal),
        fuzz_corpus.seed(escaped_code),
        fuzz_corpus.seed(letters_code),
        fuzz_corpus.seed(provisioned),
    } });
}

fn readsAnyPairBody(_: void, smith: *testing.Smith) !void {
    var buffer: [max_body_bytes]u8 = undefined;
    const body = buffer[0..smith.slice(&buffer)];
    var scratch: [max_body_bytes]u8 = undefined;

    const parsed = parse(&scratch, body) catch return;
    _ = credentials.matches(parsed.code, "19524002".*);
}

fn pointsInto(slice: []const u8, buffer: []const u8) bool {
    const start = @intFromPtr(buffer.ptr);
    const address = @intFromPtr(slice.ptr);

    return address >= start and address + slice.len <= start + buffer.len;
}

test "pair: the strings it returns live in the buffers the caller owns" {
    var scratch: [max_body_bytes]u8 = undefined;
    const body = try parse(&scratch, escaped_code);

    try testing.expect(pointsInto(body.code, &scratch));
    try testing.expect(pointsInto(body.controllerId, escaped_code));
}

test "pair: reads the fields a controller must send" {
    var scratch: [max_body_bytes]u8 = undefined;
    const body = try parse(&scratch, minimal);

    try testing.expectEqualStrings("19524002", body.code);
    try testing.expectEqualStrings("phone-1", body.controllerId);
    try testing.expectEqualStrings("phone", body.controllerName);
    try testing.expectEqual(null, body.mediaServer);
}

test "pair: reads the provisioning payload when one is sent" {
    var scratch: [max_body_bytes]u8 = undefined;
    const body = try parse(&scratch, provisioned);
    const provisioning = body.mediaServer.?;

    try testing.expectEqualStrings("http://jellyfin.local:8096", provisioning.baseUrl);
    try testing.expectEqualStrings("u1", provisioning.userId);
    try testing.expectEqualStrings("tok", provisioning.accessToken);
    try testing.expectEqualStrings("d1", provisioning.deviceId);
    try testing.expectEqualStrings("s1", provisioning.serverId);
}

test "pair: a body without a media server is legal" {
    var scratch: [max_body_bytes]u8 = undefined;

    try testing.expect((try parse(&scratch, minimal)).mediaServer == null);
}

test "pair: refuses a body that is not JSON at all" {
    var scratch: [max_body_bytes]u8 = undefined;

    try testing.expectError(error.Malformed, parse(&scratch, ""));
    try testing.expectError(error.Malformed, parse(&scratch, "{"));
    try testing.expectError(error.Malformed, parse(&scratch, "not json"));
    try testing.expectError(error.Malformed, parse(&scratch, "[]"));
    try testing.expectError(error.Malformed, parse(&scratch, "null"));
}

test "pair: refuses a body missing a field it needs" {
    var scratch: [max_body_bytes]u8 = undefined;

    try testing.expectError(error.Malformed, parse(&scratch, "{\"code\":\"19524002\"}"));
    try testing.expectError(
        error.Malformed,
        parse(&scratch, "{\"controllerId\":\"phone-1\",\"controllerName\":\"Phone\"}"),
    );
}

test "pair: refuses a field of the wrong type" {
    var scratch: [max_body_bytes]u8 = undefined;

    try testing.expectError(
        error.Malformed,
        parse(&scratch, "{\"code\":19524002,\"controllerId\":\"p\",\"controllerName\":\"P\"}"),
    );
}

test "pair: ignores a field it does not know" {
    var scratch: [max_body_bytes]u8 = undefined;
    const body = try parse(&scratch,
        \\{"code":"19524002","controllerId":"p","controllerName":"P","futureThing":{"a":[1,2]}}
    );

    try testing.expectEqualStrings("19524002", body.code);
}

test "pair: refuses an empty code or identifier" {
    var scratch: [max_body_bytes]u8 = undefined;

    try testing.expectError(
        error.Malformed,
        parse(&scratch, "{\"code\":\"\",\"controllerId\":\"p\",\"controllerName\":\"P\"}"),
    );
    try testing.expectError(
        error.Malformed,
        parse(&scratch, "{\"code\":\"19524002\",\"controllerId\":\"\",\"controllerName\":\"P\"}"),
    );
}

test "pair: refuses a field longer than its cap" {
    var scratch: [max_body_bytes]u8 = undefined;
    var buffer: [max_body_bytes]u8 = undefined;
    const oversized: [max_name_bytes + 1]u8 = @splat('n');
    const long = try std.mem.print(
        &buffer,
        "{{\"code\":\"19524002\",\"controllerId\":\"p\",\"controllerName\":\"{s}\"}}",
        .{&oversized},
    );

    try testing.expectError(error.Malformed, parse(&scratch, long));
}

test "pair: refuses a controller id that is not printable ascii" {
    var scratch: [max_body_bytes]u8 = undefined;

    try testing.expectError(error.Malformed, parse(&scratch,
        \\{"code":"19524002","controllerId":"phone\u001b","controllerName":"P"}
    ));
    try testing.expectError(error.Malformed, parse(&scratch,
        \\{"code":"19524002","controllerId":"caf\u00e9","controllerName":"P"}
    ));
}

test "pair: refuses a controller name carrying a control character" {
    var scratch: [max_body_bytes]u8 = undefined;

    try testing.expectError(error.Malformed, parse(&scratch,
        \\{"code":"19524002","controllerId":"p","controllerName":"\u001b[2Kkitchen"}
    ));
    try testing.expectError(error.Malformed, parse(&scratch,
        \\{"code":"19524002","controllerId":"p","controllerName":"tab\there"}
    ));
    try testing.expectError(error.Malformed, parse(&scratch,
        \\{"code":"19524002","controllerId":"p","controllerName":"delete\u007f"}
    ));
    try testing.expectError(error.Malformed, parse(&scratch,
        \\{"code":"19524002","controllerId":"p","controllerName":"csi\u009b2K"}
    ));
}

test "pair: accepts a controller name with letters beyond ascii" {
    var scratch: [max_body_bytes]u8 = undefined;
    const body = try parse(&scratch,
        \\{"code":"19524002","controllerId":"p","controllerName":"caf\u00e9 phone"}
    );

    try testing.expectEqualStrings("café phone", body.controllerName);
}

test "pair: refuses a provisioning payload with a field missing" {
    var scratch: [max_body_bytes]u8 = undefined;

    try testing.expectError(
        error.Malformed,
        parse(&scratch,
            \\{"code":"1","controllerId":"p","controllerName":"P","mediaServer":{"baseUrl":"http://x"}}
        ),
    );
}

test "pair: refuses a provisioning payload with an empty field" {
    var scratch: [max_body_bytes]u8 = undefined;

    try testing.expectError(
        error.Malformed,
        parse(&scratch,
            \\{"code":"1","controllerId":"p","controllerName":"P","mediaServer":{"baseUrl":"",
            \\ "userId":"u","accessToken":"t","deviceId":"d","serverId":"s"}}
        ),
    );
}

test "pair: refuses a body large enough to exhaust its scratch" {
    var scratch: [max_body_bytes]u8 = undefined;
    var buffer: [max_body_bytes]u8 = undefined;
    @memset(&buffer, 'x');
    buffer[0] = '{';

    try testing.expectError(error.Malformed, parse(&scratch, &buffer));
}

const unprovisioned = "/nonexistent/atolla/pairing";

const caller: rate_limit.Key = 0x0a00_0001;

fn provision(tmp: *testing.TmpDir, buffer: []u8, code: []const u8) !void {
    try tmp.dir.writeFile(testing.io, .{ .sub_path = "pairing", .data = code });

    try setCodePath(try std.mem.print(buffer, ".zig-cache/tmp/{s}/pairing", .{tmp.sub_path}));
}

test "pair: hands a body carrying the provisioned code on to be answered elsewhere" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var buffer: [std.Io.Dir.max_path_bytes]u8 = undefined;
    try provision(&tmp, &buffer, "19524002");
    defer setCodePath(unprovisioned) catch unreachable;

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    try testing.expectEqual(Outcome.cross, handle(held, 0, caller, minimal));
}

test "pair: accepts a code sent with a json escape in it" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var buffer: [std.Io.Dir.max_path_bytes]u8 = undefined;
    try provision(&tmp, &buffer, "19524002");
    defer setCodePath(unprovisioned) catch unreachable;

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    try testing.expectEqual(Outcome.cross, handle(held, 0, caller, escaped_code));
}

test "pair: refuses a body it cannot parse without consulting the code" {
    try setCodePath(unprovisioned);

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    try testing.expectEqualStrings("malformed_body", handle(held, 0, caller, "nope").problem.code);
}

test "pair: refuses every attempt while no code is provisioned" {
    try setCodePath(unprovisioned);

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    const outcome = handle(held, 0, caller, minimal);

    try testing.expectEqualStrings("invalid_pairing_code", outcome.problem.code);
    try testing.expectEqual(401, outcome.problem.status);
}

test "pair: refuses a code file a person could have typed by hand" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var buffer: [std.Io.Dir.max_path_bytes]u8 = undefined;
    try provision(&tmp, &buffer, "password");
    defer setCodePath(unprovisioned) catch unreachable;

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    try testing.expectEqualStrings(
        "invalid_pairing_code",
        handle(held, 0, caller, letters_code).problem.code,
    );
}

test "pair: refuses a code that is not the provisioned one" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var buffer: [std.Io.Dir.max_path_bytes]u8 = undefined;
    try provision(&tmp, &buffer, "00000000");
    defer setCodePath(unprovisioned) catch unreachable;

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    try testing.expectEqualStrings("invalid_pairing_code", handle(held, 0, caller, minimal).problem.code);
}

test "pair: throttles once a caller has spent its free attempts" {
    try setCodePath(unprovisioned);

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    for (0..3) |_| {
        try testing.expectEqual(401, handle(held, 0, caller, minimal).problem.status);
    }

    const throttled = handle(held, 0, caller, minimal).problem;

    try testing.expectEqualStrings("too_many_attempts", throttled.code);
    try testing.expectEqual(429, throttled.status);
    try testing.expectEqual(1, throttled.retryAfterSeconds);
}

test "pair: a throttled attempt does not extend the block it was refused by" {
    try setCodePath(unprovisioned);

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    for (0..5) |_| _ = handle(held, 0, caller, minimal);

    try testing.expectEqualStrings(
        "invalid_pairing_code",
        handle(held, 1_000, caller, minimal).problem.code,
    );
}

test "pair: a malformed body does not throttle a different caller" {
    try setCodePath(unprovisioned);

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    for (0..20) |index| _ = handle(held, 0, @intCast(index), "nope");

    try testing.expectEqualStrings("invalid_pairing_code", handle(held, 0, caller, minimal).problem.code);
}

test "pair: a successful pair clears the failures behind it" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var buffer: [std.Io.Dir.max_path_bytes]u8 = undefined;
    try provision(&tmp, &buffer, "19524002");
    defer setCodePath(unprovisioned) catch unreachable;

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    for (0..3) |_| _ = handle(held, 0, caller, wrong_code);

    try testing.expectEqual(Outcome.cross, handle(held, 1_000, caller, minimal));
    try testing.expectEqual(Outcome.cross, handle(held, 1_000, caller, minimal));
}

test "pair: locks pairing after ten wrong codes, however long it waits" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var buffer: [std.Io.Dir.max_path_bytes]u8 = undefined;
    try provision(&tmp, &buffer, "19524002");
    defer setCodePath(unprovisioned) catch unreachable;

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    for (0..rate_limit.lockout_failures) |index| {
        try testing.expectEqualStrings(
            "invalid_pairing_code",
            handle(held, 0, @intCast(index), wrong_code).problem.code,
        );
    }

    const locked = handle(held, std.math.maxInt(i64), caller, minimal).problem;

    try testing.expectEqualStrings("pairing_locked", locked.code);
    try testing.expectEqual(423, locked.status);
}

test "pair: a successful pair starts the lockout count again" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var buffer: [std.Io.Dir.max_path_bytes]u8 = undefined;
    try provision(&tmp, &buffer, "19524002");
    defer setCodePath(unprovisioned) catch unreachable;

    var gate: Gate = .{};
    const held = gate.acquire(testing.io);
    defer held.release();

    for (1..rate_limit.lockout_failures) |index| _ = handle(held, 0, @intCast(index), wrong_code);
    try testing.expectEqual(Outcome.cross, handle(held, 0, caller, minimal));

    for (1..rate_limit.lockout_failures) |index| _ = handle(held, 0, @intCast(index), wrong_code);

    try testing.expectEqual(Outcome.cross, handle(held, 0, caller, minimal));
}

test "pair: refuses a path too long to hold" {
    const oversized: [std.Io.Dir.max_path_bytes + 1]u8 = @splat('x');

    try testing.expectError(error.PathTooLong, setCodePath(&oversized));
}

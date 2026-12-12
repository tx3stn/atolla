//! RFC 9457 problem details, and the code vocabulary the app and the e2e switch on.
//!
//! `type` is omitted rather than written as `about:blank`, which the RFC says is what an absent
//! `type` means. That keeps it free for a documentation URL later without breaking a client.
//!
//! Extension members are flat alongside the standard ones, so they are optional fields here and
//! `emit_null_optional_fields` drops the ones a given problem does not carry. A fixed superset
//! beats a generic merge while there are two of them.

const std = @import("std");
const credentials = @import("credentials.zig");

pub const content_type: std.http.Header = .{
    .name = "content-type",
    .value = "application/problem+json",
};

/// Long enough for any problem here with its extensions, and every caller holds it on the stack.
pub const max_bytes = 512;

pub const Problem = struct {
    boot: ?[]const u8 = null,
    code: []const u8,
    controllerName: ?[]const u8 = null,
    /// Left null by default: naming the field that failed tells an unauthenticated caller which
    /// field to fix, and `/pair` is the one body a stranger on the LAN can post.
    detail: ?[]const u8 = null,
    mac: ?[]const u8 = null,
    retryAfterSeconds: ?u32 = null,
    status: u16,
    supported: ?[]const u16 = null,
    time: ?u64 = null,
    title: []const u8,
};

pub const ResponseOptions = struct {
    /// False wherever the body has not been drained, since the connection cannot be reused then.
    keep_alive: bool = true,
};

/// Answers with the problem's own status and a rendered body, and reports that status for the log.
/// Every buffer lives on this frame, so nothing allocates on a connection thread.
pub fn response(
    request: *std.http.Server.Request,
    problem: Problem,
    options: ResponseOptions,
) !u16 {
    var buffer: [max_bytes]u8 = undefined;
    var retry_buffer: [retry_after_bytes]u8 = undefined;

    var headers: [2]std.http.Header = .{ content_type, undefined };
    const count = writeRetryAfter(&headers, &retry_buffer, problem);

    request.head.expect = null;
    try request.respond(render(&buffer, problem), .{
        .status = @fromBackingInt(@intCast(problem.status)),
        .keep_alive = options.keep_alive,
        .extra_headers = headers[0..count],
    });

    return problem.status;
}

/// `Retry-After` is the mechanism a client or proxy already understands, so a problem carrying the
/// member gets the header too. Returns how many of `headers` are in use.
fn writeRetryAfter(
    headers: *[2]std.http.Header,
    buffer: *[retry_after_bytes]u8,
    problem: Problem,
) usize {
    const seconds = problem.retryAfterSeconds orelse return 1;

    headers[1] = .{
        .name = "retry-after",
        .value = std.mem.print(buffer, "{d}", .{seconds}) catch return 1,
    };

    return 2;
}

const retry_after_bytes = 16;

/// The returned slice points into `buffer`. A problem too big to render is a bug rather than a
/// runtime condition, so this falls back to the one body that always fits.
pub fn render(buffer: []u8, problem: Problem) []const u8 {
    return std.mem.print(buffer, "{f}", .{
        std.json.fmt(problem, .{ .emit_null_optional_fields = false }),
    }) catch unrenderable;
}

const unrenderable =
    \\{"code":"internal","status":500,"title":"internal error"}
;

pub const incomplete_body: Problem = .{
    .code = "incomplete_body",
    .status = 400,
    .title = "incomplete body",
};

pub const malformed_body: Problem = .{
    .code = "malformed_body",
    .status = 400,
    .title = "malformed body",
};

pub const invalid_pairing_code: Problem = .{
    .code = "invalid_pairing_code",
    .status = 401,
    .title = "invalid pairing code",
};

/// A missing header, a malformed one and an unknown token are one answer, so a caller learns
/// nothing about which tokens exist.
pub const invalid_token: Problem = .{
    .code = "invalid_token",
    .status = 401,
    .title = "invalid token",
};

pub const replayed_request: Problem = .{
    .code = "replayed_request",
    .status = 401,
    .title = "replayed request",
};

pub fn staleRequest(boot: []const u8, time: u64, mac: []const u8) Problem {
    return .{
        .boot = boot,
        .code = "stale_request",
        .mac = mac,
        .status = 401,
        .time = time,
        .title = "stale request",
    };
}

pub const not_found: Problem = .{
    .code = "not_found",
    .status = 404,
    .title = "not found",
};

pub const method_not_allowed: Problem = .{
    .code = "method_not_allowed",
    .status = 405,
    .title = "method not allowed",
};

/// A speaker serves one media server, so a push naming another is refused rather than repointing
/// it. The two media server refusals carry different statuses because a handler names its failure
/// with a status and nothing more, which is what `crossBridge` renders from.
pub const media_server_id_mismatch: Problem = .{
    .code = "media_server_id_mismatch",
    .status = 409,
    .title = "media server id mismatch",
};

pub const not_in_window: Problem = .{
    .code = "not_in_window",
    .status = 409,
    .title = "not in window",
};

pub fn playerTaken(controller_name: []const u8) Problem {
    return .{
        .code = "player_taken",
        .controllerName = controller_name,
        .status = 409,
        .title = "player taken",
    };
}

pub const pairing_unknown: Problem = .{
    .code = "pairing_unknown",
    .status = 409,
    .title = "pairing unknown",
};

pub const length_required: Problem = .{
    .code = "length_required",
    .status = 411,
    .title = "length required",
};

pub const body_too_large: Problem = .{
    .code = "body_too_large",
    .status = 413,
    .title = "body too large",
};

pub const expectation_failed: Problem = .{
    .code = "expectation_failed",
    .status = 417,
    .title = "expectation failed",
};

/// The account a credential is pushed under is asserted by the controller, so the player asks the
/// media server whose it is. The body was well formed, which is what separates this from a `400`.
pub const media_server_user_mismatch: Problem = .{
    .code = "media_server_user_mismatch",
    .status = 422,
    .title = "media server user mismatch",
};

pub const pairing_closed: Problem = .{
    .code = "pairing_closed",
    .status = 423,
    .title = "pairing closed",
};

pub fn tooManyAttempts(seconds: u32) Problem {
    return .{
        .code = "too_many_attempts",
        .retryAfterSeconds = seconds,
        .status = 429,
        .title = "too many attempts",
    };
}

pub const headers_too_large: Problem = .{
    .code = "headers_too_large",
    .status = 431,
    .title = "headers too large",
};

pub const internal: Problem = .{
    .code = "internal",
    .status = 500,
    .title = "internal error",
};

pub const not_implemented: Problem = .{
    .code = "not_implemented",
    .status = 501,
    .title = "not implemented",
};

pub const unavailable: Problem = .{
    .code = "unavailable",
    .status = 503,
    .title = "unavailable",
};

pub const busy: Problem = .{
    .code = "busy",
    .retryAfterSeconds = 1,
    .status = 503,
    .title = "busy",
};

pub const handler_timeout: Problem = .{
    .code = "handler_timeout",
    .status = 504,
    .title = "handler timeout",
};

pub const insufficient_storage: Problem = .{
    .code = "insufficient_storage",
    .status = 507,
    .title = "insufficient storage",
};

const testing = std.testing;

test "problem: renders the members it carries and omits the rest" {
    var buffer: [max_bytes]u8 = undefined;

    try testing.expectEqualStrings(
        \\{"code":"not_found","status":404,"title":"not found"}
    ,
        render(&buffer, not_found),
    );
}

test "problem: renders an extension member alongside the standard ones" {
    var buffer: [max_bytes]u8 = undefined;
    const versions = [_]u16{1};

    try testing.expectEqualStrings(
        \\{"code":"unsupported_version","status":400,"supported":[1],"title":"unsupported"}
    ,
        render(&buffer, .{
            .code = "unsupported_version",
            .status = 400,
            .supported = &versions,
            .title = "unsupported",
        }),
    );
}

test "problem: renders a stale refusal with the boot, time and mac a controller checks" {
    var buffer: [max_bytes]u8 = undefined;
    const boot = "00112233445566778899aabbccddeeff";
    const mac = "f7e19439d5a44ab29eeadc8c696ef1bf41703ff8f2710730f9bfc9a0a1c70e14";

    try testing.expectEqualStrings(
        "{\"boot\":\"" ++ boot ++ "\",\"code\":\"stale_request\",\"mac\":\"" ++ mac ++
            "\",\"status\":401,\"time\":18446744073709551615,\"title\":\"stale request\"}",
        render(&buffer, staleRequest(boot, std.math.maxInt(u64), mac)),
    );
}

test "problem: names the controller that has taken a player" {
    var buffer: [max_bytes]u8 = undefined;

    try testing.expectEqualStrings(
        \\{"code":"player_taken","controllerName":"pixel 9","status":409,"title":"player taken"}
    ,
        render(&buffer, playerTaken("pixel 9")),
    );
}

test "problem: names a controller with the longest name pairing allows, escaped in full" {
    var buffer: [max_bytes]u8 = undefined;
    const name: [credentials.max_controller_name_bytes]u8 = @splat('"');

    try testing.expect(!std.mem.eql(u8, unrenderable, render(&buffer, playerTaken(&name))));
}

test "problem: renders a detail when one is given" {
    var buffer: [max_bytes]u8 = undefined;

    try testing.expectEqualStrings(
        \\{"code":"busy","detail":"try later","status":503,"title":"busy"}
    ,
        render(&buffer, .{ .code = "busy", .detail = "try later", .status = 503, .title = "busy" }),
    );
}

test "problem: renders the backoff a throttled caller must wait out" {
    var buffer: [max_bytes]u8 = undefined;

    try testing.expectEqualStrings(
        \\{"code":"too_many_attempts","retryAfterSeconds":4,"status":429,"title":"too many attempts"}
    ,
        render(&buffer, tooManyAttempts(4)),
    );
}

test "problem: escapes a title that would otherwise break the json" {
    var buffer: [max_bytes]u8 = undefined;

    try testing.expectEqualStrings(
        \\{"code":"busy","status":503,"title":"a \"quoted\" title"}
    ,
        render(&buffer, .{ .code = "busy", .status = 503, .title = "a \"quoted\" title" }),
    );
}

// The bodies go out on a connection thread, where a panic would take the daemon with it.
test "problem: falls back to a body that fits when the buffer is too small" {
    var buffer: [8]u8 = undefined;

    try testing.expectEqualStrings(unrenderable, render(&buffer, not_found));
}

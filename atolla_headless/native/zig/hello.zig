const std = @import("std");

const content_type: std.http.Header = .{ .name = "content-type", .value = "application/json" };

pub const max_body_bytes = 1024;

var body: [max_body_bytes]u8 = undefined;
var body_len: usize = 0;

pub const SetError = error{BodyTooLarge};

/// Copied: the bytes come from JavaScript and do not outlive the call. Set before the first
/// connection, never after, so connection threads only read it.
pub fn set(bytes: []const u8) SetError!void {
    if (bytes.len > max_body_bytes) return error.BodyTooLarge;

    @memcpy(body[0..bytes.len], bytes);
    body_len = bytes.len;
}

pub fn playerId(scratch: []u8) ?[]const u8 {
    var fixed: std.heap.FixedBufferAllocator = .init(scratch);

    const parsed = std.json.parseFromSliceLeaky(struct { id: []const u8 }, fixed.allocator(), body[0..body_len], .{
        .allocate = .alloc_if_needed,
        .ignore_unknown_fields = true,
    }) catch return null;

    return parsed.id;
}

pub fn respond(request: *std.http.Server.Request) !void {
    return request.respond(body[0..body_len], .{
        .extra_headers = &.{content_type},
    });
}

const testing = std.testing;

test "hello: keeps the bytes it was given" {
    try set("{\"id\":\"abc\"}");

    try testing.expectEqualStrings("{\"id\":\"abc\"}", body[0..body_len]);
}

test "hello: replacing a longer body leaves none of it behind" {
    try set("{\"name\":\"a long player name\"}");
    try set("{}");

    try testing.expectEqualStrings("{}", body[0..body_len]);
}

test "hello: reads the player's id from the body it serves" {
    try set("{\"apiVersions\":[1],\"id\":\"fedcba9876543210\",\"name\":\"Kitchen\"}");
    defer set("") catch unreachable;

    var scratch: [max_body_bytes]u8 = undefined;

    try testing.expectEqualStrings("fedcba9876543210", playerId(&scratch).?);
}

test "hello: has no player id before a body is set" {
    try set("");

    var scratch: [max_body_bytes]u8 = undefined;

    try testing.expectEqual(null, playerId(&scratch));
}

test "hello: refuses a body it cannot store" {
    const oversized: [max_body_bytes + 1]u8 = @splat('x');

    try testing.expectError(error.BodyTooLarge, set(&oversized));
}

// The {"sealed": "..."} body of PUT /media-server and POST /command

const std = @import("std");
const wire_crypto = @import("wire_crypto");

const envelope = "{\"sealed\":\"\"}";

pub const OpenError = error{Malformed};

pub fn bodyBytes(comptime plaintext_bytes: usize) usize {
    return envelope.len + std.base64.standard.Encoder.calcSize(plaintext_bytes + wire_crypto.seal_overhead);
}

pub fn open(
    scratch: []u8,
    plaintext: []u8,
    body: []const u8,
    ad: []const u8,
    token: wire_crypto.Token,
) OpenError![]u8 {
    var fixed: std.heap.FixedBufferAllocator = .init(scratch);
    const allocator = fixed.allocator();

    const parsed = std.json.parseFromSliceLeaky(struct { sealed: []const u8 }, allocator, body, .{
        .allocate = .alloc_if_needed,
        .ignore_unknown_fields = true,
    }) catch return error.Malformed;

    const sealed_len = std.base64.standard.Decoder.calcSizeForSlice(parsed.sealed) catch return error.Malformed;
    const sealed = allocator.alloc(u8, sealed_len) catch return error.Malformed;
    std.base64.standard.Decoder.decode(sealed, parsed.sealed) catch return error.Malformed;

    return wire_crypto.unseal(plaintext, sealed, ad, token) catch return error.Malformed;
}

const testing = std.testing;
const fuzz_corpus = @import("fuzz_corpus.zig");

const example = struct {
    const ad = "PUT /media-server";
    const plaintext = "{\"accessToken\":\"t\",\"baseUrl\":\"http://x\",\"deviceId\":\"d\",\"serverId\":\"s\",\"userId\":\"u\"}";
    const token = "7c1e5a9b3d8f204617ca0be9352d8f7461a0c3d95e28b7f4016cad3928bf5e7d".*;
    const other_token = "0b5e2f8a41c7d39e6a0f4b8c2d5e7f9103a6c8e1f4b7d0a2c5e8f1b4d7a0c3e6".*;
    const max_plaintext_bytes = 256;
};

fn sealedBody(buffer: []u8, plaintext: []const u8, ad: []const u8, token: wire_crypto.Token) []const u8 {
    var raw: [example.max_plaintext_bytes + wire_crypto.seal_overhead]u8 = undefined;
    const sealed = raw[0 .. plaintext.len + wire_crypto.seal_overhead];
    wire_crypto.seal(sealed, plaintext, ad, @splat(7), token);

    var encoded: [std.base64.standard.Encoder.calcSize(raw.len)]u8 = undefined;

    return std.mem.print(buffer, "{{\"sealed\":\"{s}\"}}", .{
        std.base64.standard.Encoder.encode(&encoded, sealed),
    }) catch unreachable;
}

test "sealed_body: opens a body sealed for this route" {
    var body_buffer: [bodyBytes(example.max_plaintext_bytes)]u8 = undefined;
    const body = sealedBody(&body_buffer, example.plaintext, example.ad, example.token);

    var scratch: [2 * bodyBytes(example.max_plaintext_bytes)]u8 = undefined;
    var plaintext: [example.max_plaintext_bytes]u8 = undefined;

    try testing.expectEqualStrings(
        example.plaintext,
        try open(&scratch, &plaintext, body, example.ad, example.token),
    );
}

test "sealed_body: refuses a body sealed for another route" {
    var body_buffer: [bodyBytes(example.max_plaintext_bytes)]u8 = undefined;
    const body = sealedBody(&body_buffer, example.plaintext, "POST /command", example.token);

    var scratch: [2 * bodyBytes(example.max_plaintext_bytes)]u8 = undefined;
    var plaintext: [example.max_plaintext_bytes]u8 = undefined;

    try testing.expectError(error.Malformed, open(&scratch, &plaintext, body, example.ad, example.token));
}

test "sealed_body: refuses a body sealed with another controller's token" {
    var body_buffer: [bodyBytes(example.max_plaintext_bytes)]u8 = undefined;
    const body = sealedBody(&body_buffer, example.plaintext, example.ad, example.other_token);

    var scratch: [2 * bodyBytes(example.max_plaintext_bytes)]u8 = undefined;
    var plaintext: [example.max_plaintext_bytes]u8 = undefined;

    try testing.expectError(error.Malformed, open(&scratch, &plaintext, body, example.ad, example.token));
}

test "sealed_body: refuses a body sent in plain text" {
    var scratch: [2 * bodyBytes(example.max_plaintext_bytes)]u8 = undefined;
    var plaintext: [example.max_plaintext_bytes]u8 = undefined;

    try testing.expectError(
        error.Malformed,
        open(&scratch, &plaintext, example.plaintext, example.ad, example.token),
    );
}

test "sealed_body: refuses a sealed value that is not base64" {
    var scratch: [2 * bodyBytes(example.max_plaintext_bytes)]u8 = undefined;
    var plaintext: [example.max_plaintext_bytes]u8 = undefined;

    try testing.expectError(
        error.Malformed,
        open(&scratch, &plaintext, "{\"sealed\":\"not base64!\"}", example.ad, example.token),
    );
}

test "sealed_body: refuses a body that opens to more than the route takes" {
    var body_buffer: [bodyBytes(example.max_plaintext_bytes)]u8 = undefined;
    const body = sealedBody(&body_buffer, example.plaintext, example.ad, example.token);

    var scratch: [2 * bodyBytes(example.max_plaintext_bytes)]u8 = undefined;
    var plaintext: [example.plaintext.len - 1]u8 = undefined;

    try testing.expectError(error.Malformed, open(&scratch, &plaintext, body, example.ad, example.token));
}

test "sealed_body: fuzz any body" {
    try testing.fuzz({}, opensAnyBody, .{ .corpus = &.{
        fuzz_corpus.seed("{\"sealed\":\"AAAA\"}"),
        fuzz_corpus.seed(example.plaintext),
    } });
}

fn opensAnyBody(_: void, smith: *testing.Smith) !void {
    var body: [bodyBytes(example.max_plaintext_bytes)]u8 = undefined;
    var scratch: [2 * bodyBytes(example.max_plaintext_bytes)]u8 = undefined;
    var plaintext: [example.max_plaintext_bytes]u8 = undefined;

    _ = open(&scratch, &plaintext, body[0..smith.slice(&body)], example.ad, example.token) catch return;
}

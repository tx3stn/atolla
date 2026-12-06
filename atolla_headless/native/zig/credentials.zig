const std = @import("std");
const wire_crypto = @import("wire_crypto");

pub const digits = 8;

pub const Code = [digits]u8;

pub const token_digits = 64;

pub const Token = [token_digits]u8;

/// What `addController` keeps, so a file this parser refuses is one nothing here wrote.
pub const max_controllers = 32;

pub const max_controller_id_bytes = 64;

pub const max_controller_name_bytes = 128;

const max_file_bytes = 64;

/// A record is a 64-character token, a 64-byte id, a 128-byte name and a timestamp, plus the JSON
/// around them. Doubling that leaves room for a name in a script that costs several bytes a
/// character without letting the file reach a size a Pi Zero would feel.
const max_controller_bytes = 512;

const max_controllers_bytes = max_controllers * max_controller_bytes;

/// `std.json` needs an allocator for the record slice and its own scanner stack. Both are bounded
/// by the cap above, and the buffers are per call rather than shared: 32 connection threads reach
/// this concurrently, so one buffer between them would be a data race.
const parse_bytes = 16 * 1024;

pub const SetPathError = error{PathTooLong};

pub const signature_header = "atolla-signature";

pub const Controller = struct {
    id_buffer: [max_controller_id_bytes]u8 = undefined,
    id_len: usize = 0,
    name_buffer: [max_controller_name_bytes]u8 = undefined,
    name_len: usize = 0,

    pub fn id(self: *const Controller) []const u8 {
        return self.id_buffer[0..self.id_len];
    }

    pub fn name(self: *const Controller) []const u8 {
        return self.name_buffer[0..self.name_len];
    }

    pub fn init(id_text: []const u8, name_text: []const u8) ?Controller {
        if (id_text.len == 0 or id_text.len > max_controller_id_bytes) return null;
        if (name_text.len > max_controller_name_bytes) return null;

        var controller: Controller = .{ .id_len = id_text.len, .name_len = name_text.len };
        @memcpy(controller.id_buffer[0..id_text.len], id_text);
        @memcpy(controller.name_buffer[0..name_text.len], name_text);

        return controller;
    }
};

pub const Signer = struct {
    controller: Controller,
    token: Token,
};

pub const Verified = struct {
    controller: Controller,
    signature: wire_crypto.Signature,
    token: Token,
};

const Held = struct {
    controllerId: []const u8 = "",
    controllerName: []const u8 = "",
    token: []const u8,
};

/// The controllers file is not one route's business, unlike `/pair`'s code, so the path lives with
/// the reader rather than with a route.
var controllers_path: [std.Io.Dir.max_path_bytes]u8 = undefined;
var controllers_path_len: usize = 0;

pub fn setControllersPath(path: []const u8) SetPathError!void {
    if (path.len > controllers_path.len) return error.PathTooLong;

    @memcpy(controllers_path[0..path.len], path);
    controllers_path_len = path.len;
}

/// Which paired controller signed a request, if any. The file is read per request, so
/// `atolla pair --reset` takes effect without a restart.
pub fn verify(io: std.Io, request: *const std.http.Server.Request) ?Verified {
    const signature = signatureOf(request) orelse return null;
    const signer = signerOf(
        io,
        controllers_path[0..controllers_path_len],
        @tagName(request.head.method),
        request.head.target,
        signature,
    ) orelse return null;

    return .{ .controller = signer.controller, .signature = signature, .token = signer.token };
}

pub fn read(io: std.Io, path: []const u8) ?Code {
    var buffer: [max_file_bytes]u8 = undefined;
    const bytes = std.Io.Dir.cwd().readFile(io, path, &buffer) catch return null;

    if (bytes.len == buffer.len) return null;

    return normalized(bytes);
}

pub fn matches(submitted: []const u8, stored: Code) bool {
    const code = normalized(submitted) orelse return false;

    return std.crypto.timing_safe.eql(Code, code, stored);
}

/// Which paired controller's token made the signature's mac. Every way of failing to read or parse
/// the file refuses it, so a credential store that has been corrupted locks the daemon rather than
/// opening it: `atolla pair --reset` is the way back.
pub fn signerOf(
    io: std.Io,
    path: []const u8,
    method: []const u8,
    target: []const u8,
    signature: wire_crypto.Signature,
) ?Signer {
    var contents: [max_controllers_bytes]u8 = undefined;
    const bytes = std.Io.Dir.cwd().readFile(io, path, &contents) catch return null;

    if (bytes.len == contents.len) return null;

    var scratch: [parse_bytes]u8 = undefined;
    var fixed: std.heap.FixedBufferAllocator = .init(&scratch);

    const held = std.json.parseFromSliceLeaky(
        []const Held,
        fixed.allocator(),
        bytes,
        .{ .ignore_unknown_fields = true },
    ) catch return null;

    if (held.len > max_controllers) return null;

    for (held) |controller| {
        if (controller.token.len != token_digits) continue;

        const token: Token = controller.token[0..token_digits].*;
        const mac = wire_crypto.requestMac(
            token,
            method,
            target,
            signature.boot,
            signature.time_ms,
            signature.nonce,
            signature.body,
        );

        if (std.crypto.timing_safe.eql(wire_crypto.Mac, mac, signature.mac)) {
            const paired = Controller.init(controller.controllerId, controller.controllerName) orelse return null;

            return .{ .controller = paired, .token = token };
        }
    }

    return null;
}

pub fn signatureOf(request: *const std.http.Server.Request) ?wire_crypto.Signature {
    var found: ?wire_crypto.Signature = null;
    var headers = request.iterateHeaders();

    while (headers.next()) |header| {
        if (!std.ascii.eqlIgnoreCase(header.name, signature_header)) continue;
        if (found != null) return null;

        found = wire_crypto.parseSignature(header.value) orelse return null;
    }

    return found;
}

pub fn parseToken(text: []const u8) ?Token {
    if (text.len != token_digits) return null;

    var parsed: Token = undefined;

    for (text, 0..) |byte, index| {
        if (!std.ascii.isDigit(byte) and (byte < 'a' or byte > 'f')) return null;

        parsed[index] = byte;
    }

    return parsed;
}

fn normalized(text: []const u8) ?Code {
    var code: Code = undefined;
    var length: usize = 0;

    for (text) |byte| {
        if (std.ascii.isWhitespace(byte)) continue;
        if (!std.ascii.isDigit(byte)) return null;
        if (length == digits) return null;

        code[length] = byte;
        length += 1;
    }

    return if (length == digits) code else null;
}

const testing = std.testing;
const fuzz_corpus = @import("fuzz_corpus.zig");

const provisioned: Code = "19524002".*;

const minted_text = "7c1e5a9b3d8f204617ca0be9352d8f7461a0c3d95e28b7f4016cad3928bf5e7d";

const minted: Token = minted_text.*;

test "credentials: fuzz any pairing code or token text" {
    try testing.fuzz({}, readsAnyCredential, .{ .corpus = &.{
        fuzz_corpus.seed(minted_text),
        fuzz_corpus.seed("7C1E"),
        fuzz_corpus.seed("1952 4002"),
    } });
}

fn readsAnyCredential(_: void, smith: *testing.Smith) !void {
    var buffer: [8 * 1024]u8 = undefined;
    const text = buffer[0..smith.slice(&buffer)];

    _ = parseToken(text);
    _ = matches(text, provisioned);
}

const unknown: Token = "0000000000000000000000000000000000000000000000000000000000000000".*;

fn signedBy(token: Token, method: []const u8, target: []const u8) wire_crypto.Signature {
    var signature: wire_crypto.Signature = .{
        .body = @splat(0xbb),
        .boot = @splat(0x0b),
        .mac = undefined,
        .nonce = @splat(0x0a),
        .time_ms = 1234567,
    };
    signature.mac = wire_crypto.requestMac(
        token,
        method,
        target,
        signature.boot,
        signature.time_ms,
        signature.nonce,
        signature.body,
    );

    return signature;
}

fn fixture(tmp: *testing.TmpDir, buffer: []u8, name: []const u8, contents: []const u8) ![]const u8 {
    try tmp.dir.writeFile(testing.io, .{ .sub_path = name, .data = contents });

    return std.mem.print(buffer, ".zig-cache/tmp/{s}/{s}", .{ tmp.sub_path, name });
}

fn readFixture(contents: []const u8) !?Code {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var buffer: [std.Io.Dir.max_path_bytes]u8 = undefined;

    return read(testing.io, try fixture(&tmp, &buffer, "pairing", contents));
}

fn signerOfFixture(contents: []const u8, signature: wire_crypto.Signature) !?Signer {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var buffer: [std.Io.Dir.max_path_bytes]u8 = undefined;
    const path = try fixture(&tmp, &buffer, "controllers", contents);

    return signerOf(testing.io, path, "POST", "/command", signature);
}

/// The shape `addController` writes, so a fixture cannot drift from the file the daemon produces.
/// Every record but the last holds a token of its own, minted from its index: decimal digits are
/// lowercase hex, so the filler is the shape of a real token while never being one a test presents.
fn controllers(buffer: []u8, count: usize, last: Token) ![]const u8 {
    var writer = std.Io.Writer.fixed(buffer);

    try writer.writeByte('[');

    for (0..count) |index| {
        if (index != 0) try writer.writeByte(',');

        var filler: Token = undefined;
        _ = try std.mem.print(&filler, "{d:0>64}", .{index + 1});

        const token = if (index + 1 == count) last else filler;

        try writer.print(
            \\{{"controllerId":"phone-{d}","controllerName":"pixel {d}","pairedAt":17{d:0>11},"token":"{s}"}}
        ,
            .{ index, index, index, &token },
        );
    }

    try writer.writeByte(']');

    return writer.buffered();
}

test "credentials: reads the digits a file holds" {
    const code = (try readFixture("19524002")).?;

    try testing.expectEqualStrings("19524002", &code);
}

test "credentials: reads a file written with a trailing newline" {
    const code = (try readFixture("19524002\n")).?;

    try testing.expectEqualStrings("19524002", &code);
}

test "credentials: reads a file provisioned with the code spaced out" {
    const code = (try readFixture(" 1952 4002 \n")).?;

    try testing.expectEqualStrings("19524002", &code);
}

test "credentials: refuses a file holding the wrong number of digits" {
    try testing.expectEqual(null, try readFixture("1952400"));
    try testing.expectEqual(null, try readFixture("195240021"));
}

test "credentials: refuses a file holding something other than digits" {
    try testing.expectEqual(null, try readFixture("password"));
    try testing.expectEqual(null, try readFixture("1952400x"));
}

test "credentials: refuses a file with no code in it" {
    try testing.expectEqual(null, try readFixture(""));
    try testing.expectEqual(null, try readFixture("\n\n"));
}

test "credentials: refuses a file too large to be a code" {
    const oversized: [max_file_bytes * 2]u8 = @splat('x');

    try testing.expectEqual(null, try readFixture(&oversized));
}

test "credentials: a file that is not there is not an error" {
    try testing.expectEqual(null, read(testing.io, "/nonexistent/atolla/pairing"));
}

test "credentials: a directory where the file should be is not an error" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var buffer: [std.Io.Dir.max_path_bytes]u8 = undefined;
    const path = try std.mem.print(&buffer, ".zig-cache/tmp/{s}", .{tmp.sub_path});

    try testing.expectEqual(null, read(testing.io, path));
}

test "credentials: accepts the code exactly as it is stored" {
    try testing.expect(matches("19524002", provisioned));
}

test "credentials: accepts the spaced form the app displays" {
    try testing.expect(matches("1952 4002", provisioned));
    try testing.expect(matches(" 19524002\n", provisioned));
}

test "credentials: refuses a code that is merely close" {
    try testing.expect(!matches("19524003", provisioned));
    try testing.expect(!matches("29524002", provisioned));
}

test "credentials: refuses a code of the wrong length" {
    try testing.expect(!matches("1952400", provisioned));
    try testing.expect(!matches("195240020", provisioned));
    try testing.expect(!matches("", provisioned));
}

test "credentials: refuses a submission that is only whitespace" {
    try testing.expect(!matches("        ", provisioned));
}

test "credentials: finds the paired token that signed a request" {
    var buffer: [max_controllers_bytes]u8 = undefined;
    const contents = try controllers(&buffer, 1, minted);

    try testing.expectEqual(minted, (try signerOfFixture(contents, signedBy(minted, "POST", "/command"))).?.token);
}

test "credentials: finds the signing token in any record, not just the first" {
    var buffer: [max_controllers_bytes]u8 = undefined;
    const contents = try controllers(&buffer, max_controllers, minted);

    try testing.expectEqual(minted, (try signerOfFixture(contents, signedBy(minted, "POST", "/command"))).?.token);
}

test "credentials: names the paired controller that signed a request" {
    var buffer: [max_controllers_bytes]u8 = undefined;
    const contents = try controllers(&buffer, 3, minted);

    const signer = (try signerOfFixture(contents, signedBy(minted, "POST", "/command"))).?;

    try testing.expectEqualStrings("phone-2", signer.controller.id());
    try testing.expectEqualStrings("pixel 2", signer.controller.name());
}

test "credentials: finds the signer in a full file of the longest ids and names pairing allows" {
    var buffer: [max_controllers_bytes]u8 = undefined;
    var writer = std.Io.Writer.fixed(&buffer);
    const id: [max_controller_id_bytes]u8 = @splat('i');
    const name: [max_controller_name_bytes]u8 = @splat('"');

    try writer.writeByte('[');
    for (0..max_controllers) |index| {
        if (index != 0) try writer.writeByte(',');

        var filler: Token = undefined;
        _ = try std.mem.print(&filler, "{d:0>64}", .{index + 1});
        const token = if (index + 1 == max_controllers) minted else filler;

        try writer.print("{f}", .{std.json.fmt(.{
            .controllerId = &id,
            .controllerName = &name,
            .pairedAt = 1758000000000,
            .token = &token,
        }, .{})});
    }
    try writer.writeByte(']');

    const signer = (try signerOfFixture(writer.buffered(), signedBy(minted, "POST", "/command"))).?;

    try testing.expectEqualStrings(&name, signer.controller.name());
}

test "credentials: refuses a signer whose id or name is longer than pairing allows" {
    const long_id: [max_controller_id_bytes + 1]u8 = @splat('i');
    const long_name: [max_controller_name_bytes + 1]u8 = @splat('n');
    var buffer: [max_controller_bytes]u8 = undefined;

    const id_record = try std.mem.print(&buffer, "{f}", .{std.json.fmt(.{.{
        .controllerId = &long_id,
        .controllerName = "pixel",
        .token = minted_text,
    }}, .{})});
    try testing.expectEqual(null, try signerOfFixture(id_record, signedBy(minted, "POST", "/command")));

    const name_record = try std.mem.print(&buffer, "{f}", .{std.json.fmt(.{.{
        .controllerId = "phone-0",
        .controllerName = &long_name,
        .token = minted_text,
    }}, .{})});
    try testing.expectEqual(null, try signerOfFixture(name_record, signedBy(minted, "POST", "/command")));
}

test "credentials: refuses a signature no paired token made" {
    var buffer: [max_controllers_bytes]u8 = undefined;
    const contents = try controllers(&buffer, 4, minted);

    try testing.expectEqual(null, try signerOfFixture(contents, signedBy(unknown, "POST", "/command")));
}

test "credentials: refuses a signature made for another method or target" {
    var buffer: [max_controllers_bytes]u8 = undefined;
    const contents = try controllers(&buffer, 1, minted);

    try testing.expectEqual(null, try signerOfFixture(contents, signedBy(minted, "GET", "/command")));
    try testing.expectEqual(null, try signerOfFixture(contents, signedBy(minted, "POST", "/state")));
}

test "credentials: refuses every signature when nothing is paired" {
    try testing.expectEqual(null, try signerOfFixture("[]", signedBy(minted, "POST", "/command")));
}

test "credentials: refuses a signature when the file is not there" {
    const signature = signedBy(minted, "POST", "/command");

    try testing.expectEqual(null, signerOf(testing.io, "/nonexistent/atolla/controllers", "POST", "/command", signature));
}

test "credentials: refuses a signature when a directory is where the file should be" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var buffer: [std.Io.Dir.max_path_bytes]u8 = undefined;
    const path = try std.mem.print(&buffer, ".zig-cache/tmp/{s}", .{tmp.sub_path});

    try testing.expectEqual(null, signerOf(testing.io, path, "POST", "/command", signedBy(minted, "POST", "/command")));
}

test "credentials: refuses a signature when the file is not json" {
    const signature = signedBy(minted, "POST", "/command");

    try testing.expectEqual(null, try signerOfFixture("", signature));
    try testing.expectEqual(null, try signerOfFixture("[{", signature));
    try testing.expectEqual(null, try signerOfFixture("not json at all", signature));
}

test "credentials: refuses a signature when the file is not an array of records" {
    const signature = signedBy(minted, "POST", "/command");

    try testing.expectEqual(null, try signerOfFixture("{}", signature));
    try testing.expectEqual(null, try signerOfFixture("[\"token\"]", signature));
}

test "credentials: refuses a record carrying no token" {
    try testing.expectEqual(null, try signerOfFixture(
        "[{\"controllerId\":\"phone-1\"}]",
        signedBy(minted, "POST", "/command"),
    ));
}

test "credentials: skips a record holding a token of the wrong length" {
    try testing.expectEqual(null, try signerOfFixture(
        "[{\"token\":\"7c1e5a9b\"}]",
        signedBy(minted, "POST", "/command"),
    ));
}

test "credentials: refuses a file holding more controllers than the cap" {
    var buffer: [max_controllers_bytes * 2]u8 = undefined;
    const over = try controllers(&buffer, max_controllers + 1, minted);

    try testing.expectEqual(null, try signerOfFixture(over, signedBy(minted, "POST", "/command")));
}

test "credentials: refuses a file too large to be the controllers list" {
    var buffer: [max_controllers_bytes * 2]u8 = undefined;
    @memset(&buffer, ' ');
    buffer[0] = '[';
    buffer[buffer.len - 1] = ']';

    try testing.expectEqual(null, try signerOfFixture(&buffer, signedBy(minted, "POST", "/command")));
}

test "credentials: takes a token of 64 lowercase hex digits" {
    try testing.expectEqual(minted, parseToken(minted_text));
}

test "credentials: refuses a token of the wrong length" {
    try testing.expectEqual(null, parseToken("7c1e5a9b"));
    try testing.expectEqual(null, parseToken(minted_text ++ "0"));
}

test "credentials: refuses a token that is not lowercase hex" {
    try testing.expectEqual(null, parseToken("7C1E5A9B3D8F204617CA0BE9352D8F7461A0C3D95E28B7F4016CAD3928BF5E7D"));
    try testing.expectEqual(null, parseToken("7c1e5a9b3d8f204617ca0be9352d8f7461a0c3d95e28b7f4016cad3928bf5e7z"));
}

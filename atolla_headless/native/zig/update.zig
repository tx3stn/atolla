const std = @import("std");
const builtin = @import("builtin");

const Sha256 = std.crypto.hash.sha2.Sha256;

pub const Result = enum(u8) {
    installed = 0,
    digest_mismatch = 1,
    permission_denied = 2,
    wont_run = 3,
    failed = 4,
};

const arch_name = switch (builtin.cpu.arch) {
    .aarch64 => "arm64",
    .x86_64 => "amd64",
    else => @tagName(builtin.cpu.arch),
};

const platform: [:0]const u8 = @tagName(builtin.os.tag) ++ "-" ++ arch_name;

var single_threaded_with_allocator: std.Io.Threaded = init: {
    var threaded: std.Io.Threaded = .init_single_threaded;
    threaded.allocator = std.heap.c_allocator;
    break :init threaded;
};

export fn atolla_update_executable_path(out: [*]u8, len: usize) usize {
    return std.process.executablePath(single_threaded_with_allocator.io(), out[0..len]) catch 0;
}

export fn atolla_update_install(
    path: [*]const u8,
    path_len: usize,
    bytes: [*]const u8,
    bytes_len: usize,
    digest: [*]const u8,
    digest_len: usize,
    version: [*]const u8,
    version_len: usize,
) u8 {
    const io = single_threaded_with_allocator.io();
    const target = path[0..path_len];

    const dir_path = std.fs.path.dirname(target) orelse return @backingInt(Result.failed);
    var dir = std.Io.Dir.cwd().openDir(io, dir_path, .{}) catch |err| return @backingInt(failure(err));
    defer dir.close(io);

    return @backingInt(install(
        std.heap.c_allocator,
        io,
        dir,
        std.fs.path.basename(target),
        bytes[0..bytes_len],
        digest[0..digest_len],
        version[0..version_len],
    ));
}

export fn atolla_update_platform() [*:0]const u8 {
    return platform;
}

pub fn install(
    gpa: std.mem.Allocator,
    io: std.Io,
    dir: std.Io.Dir,
    name: []const u8,
    bytes: []const u8,
    digest_hex: []const u8,
    version: []const u8,
) Result {
    if (!std.mem.eql(u8, &hexDigest(bytes), digest_hex)) return .digest_mismatch;

    const staged = std.mem.concat(gpa, u8, &.{ name, ".new" }) catch return .failed;
    defer gpa.free(staged);

    dir.deleteFile(io, staged) catch |err| switch (err) {
        error.FileNotFound => {},
        else => return failure(err),
    };

    stage(io, dir, staged, bytes) catch |err| {
        dir.deleteFile(io, staged) catch {};
        return failure(err);
    };

    if (!reportsVersion(gpa, io, dir, staged, version)) {
        dir.deleteFile(io, staged) catch {};
        return .wont_run;
    }

    dir.rename(staged, dir, name, io) catch |err| {
        dir.deleteFile(io, staged) catch {};
        return failure(err);
    };

    return .installed;
}

fn failure(err: anyerror) Result {
    return switch (err) {
        error.AccessDenied, error.PermissionDenied => .permission_denied,
        else => .failed,
    };
}

fn hexDigest(bytes: []const u8) [Sha256.digest_length * 2]u8 {
    var digest: [Sha256.digest_length]u8 = undefined;
    Sha256.hash(bytes, &digest, .{});
    return std.fmt.bytesToHex(digest, .lower);
}

fn reportsVersion(gpa: std.mem.Allocator, io: std.Io, dir: std.Io.Dir, staged: []const u8, version: []const u8) bool {
    const result = std.process.run(gpa, io, .{
        .argv = &.{ staged, "--no-color", "--version" },
        .exe = .{ .path = dir },
    }) catch return false;
    defer gpa.free(result.stdout);
    defer gpa.free(result.stderr);

    return result.term.success() and std.mem.eql(u8, std.mem.trim(u8, result.stdout, &std.ascii.whitespace), version);
}

fn stage(io: std.Io, dir: std.Io.Dir, staged: []const u8, bytes: []const u8) !void {
    var file = try dir.createFile(io, staged, .{ .exclusive = true });
    defer file.close(io);

    try file.writeStreamingAll(io, bytes);
    try file.setPermissions(io, .fromMode(0o755));
    try file.sync(io);
}

const testing = std.testing;

const binary_name = "atolla";
const staged_name = binary_name ++ ".new";

fn testIo() std.Io {
    return single_threaded_with_allocator.io();
}

fn fakeRelease(comptime version: []const u8, comptime exit_code: []const u8) []const u8 {
    return "#!/bin/sh\necho " ++ version ++ "\nexit " ++ exit_code ++ "\n";
}

fn expectContents(dir: std.Io.Dir, name: []const u8, expected: []const u8) !void {
    var buffer: [256]u8 = undefined;
    try testing.expectEqualStrings(expected, try dir.readFile(testIo(), name, &buffer));
}

fn expectNoStagedFile(dir: std.Io.Dir) !void {
    try testing.expectError(error.FileNotFound, dir.statFile(testIo(), staged_name, .{}));
}

fn installRelease(dir: std.Io.Dir, release: []const u8, digest_hex: []const u8, version: []const u8) Result {
    return install(testing.allocator, testIo(), dir, binary_name, release, digest_hex, version);
}

test "update: a matching digest replaces the binary, executable by everyone" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();
    try tmp.dir.writeFile(testIo(), .{ .sub_path = binary_name, .data = "old" });

    const release = fakeRelease("1.3.0", "0");
    try testing.expectEqual(Result.installed, installRelease(tmp.dir, release, &hexDigest(release), "1.3.0"));

    try expectContents(tmp.dir, binary_name, release);
    const stat = try tmp.dir.statFile(testIo(), binary_name, .{});
    try testing.expectEqual(0o755, stat.permissions.toMode() & 0o777);
    try expectNoStagedFile(tmp.dir);
}

test "update: a digest mismatch leaves the binary as it was" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();
    try tmp.dir.writeFile(testIo(), .{ .sub_path = binary_name, .data = "old" });

    const release = fakeRelease("1.3.0", "0");
    try testing.expectEqual(Result.digest_mismatch, installRelease(tmp.dir, release, &hexDigest("other"), "1.3.0"));

    try expectContents(tmp.dir, binary_name, "old");
    try expectNoStagedFile(tmp.dir);
}

test "update: a release that reports another version isn't installed" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();
    try tmp.dir.writeFile(testIo(), .{ .sub_path = binary_name, .data = "old" });

    const release = fakeRelease("1.2.9", "0");
    try testing.expectEqual(Result.wont_run, installRelease(tmp.dir, release, &hexDigest(release), "1.3.0"));

    try expectContents(tmp.dir, binary_name, "old");
    try expectNoStagedFile(tmp.dir);
}

test "update: a release that fails to run isn't installed" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();
    try tmp.dir.writeFile(testIo(), .{ .sub_path = binary_name, .data = "old" });

    const release = fakeRelease("1.3.0", "1");
    try testing.expectEqual(Result.wont_run, installRelease(tmp.dir, release, &hexDigest(release), "1.3.0"));

    try expectContents(tmp.dir, binary_name, "old");
    try expectNoStagedFile(tmp.dir);
}

test "update: a staged file left by an earlier attempt doesn't block an install" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();
    try tmp.dir.writeFile(testIo(), .{ .sub_path = binary_name, .data = "old" });
    try tmp.dir.writeFile(testIo(), .{ .sub_path = staged_name, .data = "half" });

    const release = fakeRelease("1.3.0", "0");
    try testing.expectEqual(Result.installed, installRelease(tmp.dir, release, &hexDigest(release), "1.3.0"));

    try expectContents(tmp.dir, binary_name, release);
    try expectNoStagedFile(tmp.dir);
}

test "update: a directory it can't write to is permission denied" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();
    try tmp.dir.writeFile(testIo(), .{ .sub_path = binary_name, .data = "old" });

    try tmp.dir.setPermissions(testIo(), .fromMode(0o555));
    defer tmp.dir.setPermissions(testIo(), .fromMode(0o755)) catch {};

    const release = fakeRelease("1.3.0", "0");
    try testing.expectEqual(Result.permission_denied, installRelease(tmp.dir, release, &hexDigest(release), "1.3.0"));

    try expectContents(tmp.dir, binary_name, "old");
    try expectNoStagedFile(tmp.dir);
}

const std = @import("std");

pub const Result = enum(u8) {
    private = 0,
    open = 1,
    failed = 2,
};

export fn atolla_data_dir_prepare(path: [*]const u8, len: usize) u8 {
    const io = std.Io.Threaded.global_single_threaded.io();

    return @backingInt(prepare(io, path[0..len]));
}

pub fn prepare(io: std.Io, path: []const u8) Result {
    const cwd = std.Io.Dir.cwd();

    if (std.fs.path.dirname(path)) |parent| {
        cwd.createDirPath(io, parent) catch return .failed;
    }

    cwd.createDir(io, path, .fromMode(0o700)) catch |err| switch (err) {
        error.PathAlreadyExists => {},
        else => return .failed,
    };

    const stat = cwd.statFile(io, path, .{}) catch return .failed;
    if (stat.kind != .directory) return .failed;

    return if (stat.permissions.toMode() & 0o077 == 0) .private else .open;
}

const testing = std.testing;

fn directoryWithMode(tmp: *testing.TmpDir, name: []const u8, mode: std.posix.mode_t) !void {
    try tmp.dir.createDir(testing.io, name, .fromMode(0o700));

    var directory = try tmp.dir.openDir(testing.io, name, .{});
    defer directory.close(testing.io);

    try directory.setPermissions(testing.io, .fromMode(mode));
}

fn modeOf(tmp: *testing.TmpDir, name: []const u8) !std.posix.mode_t {
    const stat = try tmp.dir.statFile(testing.io, name, .{});

    return stat.permissions.toMode() & 0o777;
}

test "data_dir: creates a missing data directory, and the directories above it, that only its owner can use" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    var buffer: [128]u8 = undefined;
    const path = try std.fmt.bufPrint(&buffer, ".zig-cache/tmp/{s}/home/atolla", .{tmp.sub_path});

    try testing.expectEqual(Result.private, prepare(testing.io, path));
    try testing.expectEqual(0o700, try modeOf(&tmp, "home/atolla"));
}

test "data_dir: leaves a directory only its owner can use as it is" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    try directoryWithMode(&tmp, "data", 0o700);

    var buffer: [128]u8 = undefined;
    const path = try std.fmt.bufPrint(&buffer, ".zig-cache/tmp/{s}/data", .{tmp.sub_path});

    try testing.expectEqual(Result.private, prepare(testing.io, path));
    try testing.expectEqual(0o700, try modeOf(&tmp, "data"));
}

test "data_dir: reports a directory other accounts can read, and leaves its mode alone" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    try directoryWithMode(&tmp, "data", 0o755);

    var buffer: [128]u8 = undefined;
    const path = try std.fmt.bufPrint(&buffer, ".zig-cache/tmp/{s}/data", .{tmp.sub_path});

    try testing.expectEqual(Result.open, prepare(testing.io, path));
    try testing.expectEqual(0o755, try modeOf(&tmp, "data"));
}

test "data_dir: reports a directory its group can enter" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    try directoryWithMode(&tmp, "data", 0o710);

    var buffer: [128]u8 = undefined;
    const path = try std.fmt.bufPrint(&buffer, ".zig-cache/tmp/{s}/data", .{tmp.sub_path});

    try testing.expectEqual(Result.open, prepare(testing.io, path));
}

test "data_dir: a file where the directory should be fails rather than passing as private" {
    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();

    try tmp.dir.writeFile(testing.io, .{ .sub_path = "data", .data = "" });

    var buffer: [128]u8 = undefined;
    const path = try std.fmt.bufPrint(&buffer, ".zig-cache/tmp/{s}/data", .{tmp.sub_path});

    try testing.expectEqual(Result.failed, prepare(testing.io, path));
}

const std = @import("std");
const log = @import("log.zig");

export fn atolla_disable_core_dumps() void {
    std.posix.setrlimit(.CORE, .{ .cur = 0, .max = 0 }) catch |err| {
        log.err("process", "could not turn off core dumps {f}", .{log.fields(.{ .err = @errorName(err) })});
    };
}

//! Coverage-guided fuzzing of the daemon's network parsers: `zig build fuzz --fuzz=<runs>`, run by
//! `bun run fuzz:zig`. Bazel builds the daemon; this file only exists for the fuzzer.

const std = @import("std");

/// Zig 0.16.0's test runner hands an error return trace to `writeStackTrace`, which no longer
/// takes one, so every test fails to compile in fuzz mode.
const broken_call = "std.debug.writeStackTrace(trace, stderr)";
const fixed_call = "std.debug.writeErrorReturnTrace(trace, stderr)";

pub fn build(b: *std.Build) !void {
    const tests = b.addTest(.{
        .root_module = b.createModule(.{
            .root_source_file = b.path("atolla_headless.zig"),
            .target = b.graph.host,
            .optimize = .ReleaseSafe,
            .link_libc = true,
        }),
        .filters = &.{": fuzz "},
        .test_runner = .{ .path = try testRunner(b), .mode = .server },
    });

    b.step("fuzz", "fuzz everything the network reaches").dependOn(&b.addRunArtifact(tests).step);
}

fn testRunner(b: *std.Build) !std.Build.LazyPath {
    const source = try b.graph.zig_lib_directory.handle.readFileAlloc(
        b.graph.io,
        "compiler/test_runner.zig",
        b.allocator,
        .limited(1024 * 1024),
    );

    if (std.mem.indexOf(u8, source, broken_call) == null) {
        std.debug.panic("this Zig's test runner no longer has the broken call, so the workaround in build.zig can go", .{});
    }

    const fixed = try std.mem.replaceOwned(u8, b.allocator, source, broken_call, fixed_call);

    return b.addWriteFiles().add("test_runner.zig", fixed);
}

//! Coverage-guided fuzzing of the daemon's network parsers: `zig build fuzz --fuzz=<runs>`, run by
//! `bun run fuzz:zig`. Bazel builds the daemon; this file only exists for the fuzzer.

const std = @import("std");

pub fn build(b: *std.Build) void {
    const tests = b.addTest(.{
        .root_module = b.createModule(.{
            .root_source_file = b.path("atolla_headless.zig"),
            .target = b.graph.host,
            .optimize = .safe,
            .link_libc = true,
        }),
        .filters = &.{": fuzz "},
    });

    b.step("fuzz", "fuzz everything the network reaches").dependOn(&b.addRunArtifact(tests).step);
}

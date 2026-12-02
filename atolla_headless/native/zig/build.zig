//! Coverage-guided fuzzing of the daemon's network parsers: `zig build fuzz --fuzz=<runs>`, run by
//! `bun run fuzz:zig`. Bazel builds the daemon; this file only exists for the fuzzer.

const std = @import("std");

pub fn build(b: *std.Build) void {
    const wire_crypto = b.createModule(.{
        .root_source_file = b.path("../../../atolla_sync/native/zig/wire_crypto.zig"),
        .target = b.graph.host,
        .optimize = .safe,
    });

    const tests = b.addTest(.{
        .root_module = b.createModule(.{
            .root_source_file = b.path("atolla_headless.zig"),
            .target = b.graph.host,
            .optimize = .safe,
            .link_libc = true,
            .imports = &.{.{ .name = "wire_crypto", .module = wire_crypto }},
        }),
        .filters = &.{": fuzz "},
    });

    const wire_tests = b.addTest(.{
        .root_module = wire_crypto,
        .filters = &.{": fuzz "},
    });

    const fuzz = b.step("fuzz", "fuzz everything the network reaches");
    fuzz.dependOn(&b.addRunArtifact(tests).step);
    fuzz.dependOn(&b.addRunArtifact(wire_tests).step);
}

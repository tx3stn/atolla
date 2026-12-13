// Single compilation root for the daemon's Zig code.
const std = @import("std");

comptime {
    _ = @import("admission.zig");
    _ = @import("api_version.zig");
    _ = @import("audio_player.zig");
    _ = @import("audio_stream.zig");
    _ = @import("audio_wire.zig");
    _ = @import("bridge.zig");
    _ = @import("cache_window.zig");
    _ = @import("clock.zig");
    _ = @import("command.zig");
    _ = @import("core_dumps.zig");
    _ = @import("credentials.zig");
    _ = @import("data_dir.zig");
    _ = @import("driver.zig");
    _ = @import("dscp.zig");
    _ = @import("fuzz_corpus.zig");
    _ = @import("gst.zig");
    _ = @import("gst_net.zig");
    _ = @import("hello.zig");
    _ = @import("http_server.zig");
    _ = @import("local_address.zig");
    _ = @import("log.zig");
    _ = @import("media_fetcher.zig");
    _ = @import("media_server.zig");
    _ = @import("media_store.zig");
    _ = @import("pair.zig");
    _ = @import("port_check.zig");
    _ = @import("problem.zig");
    _ = @import("random_bytes.zig");
    _ = @import("rate_limit.zig");
    _ = @import("replay_guard.zig");
    _ = @import("router.zig");
    _ = @import("sealed_body.zig");
    _ = @import("socket_reader.zig");
    _ = @import("state.zig");
    _ = @import("stream_key.zig");
    _ = @import("update.zig");
    _ = @import("wav.zig");
}

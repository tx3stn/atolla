const std = @import("std");

/// The values cross the C ABI to the `switch` in `Server.ts`, so they are explicit and only ever
/// appended to.
pub const Route = enum(u32) {
    hello = 0,
    pair = 1,
    command = 2,
    state = 3,
    media_server = 4,
    stream_key = 6,
    media = 7,
    cache_window = 8,
    pair_confirm = 9,
    driver = 10,
};

pub const Outcome = union(enum) {
    route: Route,
    not_found,
    method_not_allowed,
};

const Entry = struct {
    method: std.http.Method,
    path: []const u8,
    route: Route,
    /// Whether a controller token admits the request. The table is where a route is declared, so
    /// it is also where the answer lives, mirroring the spec's default security and its overrides.
    token: bool = true,
    driver: bool = false,
    prefix: bool = false,
};

const table = [_]Entry{
    .{ .method = .GET, .path = "/hello", .route = .hello, .token = false },
    .{ .method = .POST, .path = "/pair", .route = .pair, .token = false },
    .{ .method = .POST, .path = "/pair/confirm", .route = .pair_confirm, .token = false },
    .{ .method = .POST, .path = "/command", .route = .command, .driver = true },
    .{ .method = .GET, .path = "/state", .route = .state },
    .{ .method = .PUT, .path = "/media-server", .route = .media_server },
    .{ .method = .GET, .path = "/stream-key", .route = .stream_key, .driver = true },
    .{ .method = .PUT, .path = "/media/", .route = .media, .driver = true, .prefix = true },
    .{ .method = .PUT, .path = "/media", .route = .cache_window, .driver = true },
    .{ .method = .PUT, .path = "/driver", .route = .driver },
};

pub fn mediaTrackId(target: []const u8) []const u8 {
    return pathOf(target)["/media/".len..];
}

pub fn requiresDriver(route: Route) bool {
    for (table) |entry| {
        if (entry.route == route) return entry.driver;
    }

    return false;
}

pub fn requiresToken(route: Route) bool {
    for (table) |entry| {
        if (entry.route == route) return entry.token;
    }

    return true;
}

pub fn resolve(method: std.http.Method, target: []const u8) Outcome {
    const path = pathOf(target);
    var claimed = false;

    for (table) |entry| {
        if (!matches(entry, path)) continue;
        if (entry.method == method) return .{ .route = entry.route };

        claimed = true;
    }

    return if (claimed) .method_not_allowed else .not_found;
}

fn matches(entry: Entry, path: []const u8) bool {
    if (!entry.prefix) return std.mem.eql(u8, path, entry.path);

    return path.len > entry.path.len and std.mem.startsWith(u8, path, entry.path);
}

fn pathOf(target: []const u8) []const u8 {
    return target[0 .. std.mem.findScalar(u8, target, '?') orelse target.len];
}

const testing = std.testing;
const fuzz_corpus = @import("fuzz_corpus.zig");

test "router: fuzz any target against every method" {
    try testing.fuzz({}, resolvesAnyTarget, .{ .corpus = &.{
        fuzz_corpus.seed("/hello"),
        fuzz_corpus.seed("/pair"),
        fuzz_corpus.seed("/pair/confirm"),
        fuzz_corpus.seed("/command"),
        fuzz_corpus.seed("/state?since=3"),
        fuzz_corpus.seed("/media-server"),
        fuzz_corpus.seed("/stream-key"),
        fuzz_corpus.seed("/media/track-1?x=1"),
        fuzz_corpus.seed("/media"),
        fuzz_corpus.seed("/driver"),
    } });
}

fn resolvesAnyTarget(_: void, smith: *testing.Smith) !void {
    var buffer: [8 * 1024]u8 = undefined;
    const target = buffer[0..smith.slice(&buffer)];

    for (std.enums.values(std.http.Method)) |method| {
        switch (resolve(method, target)) {
            .route => |route| if (route == .media) {
                _ = mediaTrackId(target);
            },
            .not_found, .method_not_allowed => {},
        }
    }
}

test "router: resolves the hello route" {
    try testing.expectEqual(Outcome{ .route = .hello }, resolve(.GET, "/hello"));
}

test "router: matches the path without the query string" {
    try testing.expectEqual(Outcome{ .route = .hello }, resolve(.GET, "/hello?since=4"));
}

test "router: refuses a known path reached with the wrong method" {
    for ([_]std.http.Method{ .POST, .PUT, .DELETE }) |method| {
        try testing.expectEqual(Outcome.method_not_allowed, resolve(method, "/hello"));
    }
}

test "router: does not claim a path that merely starts with a route" {
    try testing.expectEqual(Outcome.not_found, resolve(.GET, "/hello/there"));
    try testing.expectEqual(Outcome.not_found, resolve(.GET, "/helloooo"));
}

test "router: an unknown path is not found whatever the method" {
    try testing.expectEqual(Outcome.not_found, resolve(.GET, "/nope"));
    try testing.expectEqual(Outcome.not_found, resolve(.POST, "/nope"));
}

test "router: resolves every route in the table" {
    try testing.expectEqual(Outcome{ .route = .pair }, resolve(.POST, "/pair"));
    try testing.expectEqual(Outcome{ .route = .pair_confirm }, resolve(.POST, "/pair/confirm"));
    try testing.expectEqual(Outcome{ .route = .command }, resolve(.POST, "/command"));
    try testing.expectEqual(Outcome{ .route = .state }, resolve(.GET, "/state?since=4"));
    try testing.expectEqual(Outcome{ .route = .media_server }, resolve(.PUT, "/media-server"));
    try testing.expectEqual(Outcome{ .route = .stream_key }, resolve(.GET, "/stream-key"));
    try testing.expectEqual(Outcome{ .route = .media }, resolve(.PUT, "/media/track-1"));
    try testing.expectEqual(Outcome{ .route = .cache_window }, resolve(.PUT, "/media"));
    try testing.expectEqual(Outcome{ .route = .driver }, resolve(.PUT, "/driver"));
}

test "router: a media upload names its track after the prefix" {
    try testing.expectEqual(Outcome{ .route = .media }, resolve(.PUT, "/media/track-1?x=1"));
    try testing.expectEqualStrings("track-1", mediaTrackId("/media/track-1?x=1"));
}

test "router: a media upload naming no track is not found" {
    try testing.expectEqual(Outcome.not_found, resolve(.PUT, "/media/"));
}

test "router: a route is reachable only by its own method" {
    try testing.expectEqual(Outcome.method_not_allowed, resolve(.GET, "/pair"));
    try testing.expectEqual(Outcome.method_not_allowed, resolve(.POST, "/state"));
    try testing.expectEqual(Outcome.method_not_allowed, resolve(.POST, "/media-server"));
    try testing.expectEqual(Outcome.method_not_allowed, resolve(.POST, "/stream-key"));
    try testing.expectEqual(Outcome.method_not_allowed, resolve(.GET, "/media/track-1"));
    try testing.expectEqual(Outcome.method_not_allowed, resolve(.GET, "/media"));
    try testing.expectEqual(Outcome.method_not_allowed, resolve(.GET, "/driver"));
}

test "router: only the discovery and pairing routes are reachable without a token" {
    try testing.expect(!requiresToken(.hello));
    try testing.expect(!requiresToken(.pair));
    try testing.expect(!requiresToken(.pair_confirm));
    try testing.expect(requiresToken(.command));
    try testing.expect(requiresToken(.state));
    try testing.expect(requiresToken(.media_server));
    try testing.expect(requiresToken(.stream_key));
    try testing.expect(requiresToken(.media));
    try testing.expect(requiresToken(.cache_window));
    try testing.expect(requiresToken(.driver));
}

test "router: only commands, cache windows, uploads and the stream key need the driver" {
    try testing.expect(requiresDriver(.command));
    try testing.expect(requiresDriver(.cache_window));
    try testing.expect(requiresDriver(.media));
    try testing.expect(requiresDriver(.stream_key));
    try testing.expect(!requiresDriver(.hello));
    try testing.expect(!requiresDriver(.pair));
    try testing.expect(!requiresDriver(.pair_confirm));
    try testing.expect(!requiresDriver(.state));
    try testing.expect(!requiresDriver(.media_server));
    try testing.expect(!requiresDriver(.driver));
}

test "router: a route defaults to needing a token" {
    for (table) |entry| {
        if (entry.token) continue;

        try testing.expect(entry.route == .hello or entry.route == .pair or entry.route == .pair_confirm);
    }
}

test "router: route ids are stable" {
    try testing.expectEqual(0, @backingInt(Route.hello));
    try testing.expectEqual(1, @backingInt(Route.pair));
    try testing.expectEqual(2, @backingInt(Route.command));
    try testing.expectEqual(3, @backingInt(Route.state));
    try testing.expectEqual(4, @backingInt(Route.media_server));
    try testing.expectEqual(6, @backingInt(Route.stream_key));
    try testing.expectEqual(7, @backingInt(Route.media));
    try testing.expectEqual(8, @backingInt(Route.cache_window));
    try testing.expectEqual(9, @backingInt(Route.pair_confirm));
    try testing.expectEqual(10, @backingInt(Route.driver));
}

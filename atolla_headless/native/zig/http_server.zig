const std = @import("std");
const net = std.Io.net;
const admission = @import("admission.zig");
const api_version = @import("api_version.zig");
const bridge = @import("bridge.zig");
const cache_window = @import("cache_window.zig");
const command = @import("command.zig");
const credentials = @import("credentials.zig");
const driver = @import("driver.zig");
const hello = @import("hello.zig");
const log = @import("log.zig");
const media_fetcher = @import("media_fetcher.zig");
const media_server = @import("media_server.zig");
const media_store = @import("media_store.zig");
const pair = @import("pair.zig");
const problem = @import("problem.zig");
const rate_limit = @import("rate_limit.zig");
const replay_guard = @import("replay_guard.zig");
const router = @import("router.zig");
const sealed_body = @import("sealed_body.zig");
const socket_reader = @import("socket_reader.zig");
const state = @import("state.zig");
const stream_key = @import("stream_key.zig");
const wire_crypto = @import("wire_crypto");

/// `std.http.Server` caps the head at the reader buffer's size, so this is the header limit and
/// not just an allocation.
const head_buffer_bytes = 8 * 1024;

/// The cap for routes that do not yet declare their own.
const unrouted_body_bytes = 4 * 1024;

/// One buffer per connection thread, sized for the largest cap any route declares. A body over
/// its own route's cap is refused from the content-length, before a byte of it is read.
const max_route_body_bytes = blk: {
    var most: usize = 0;
    for (std.enums.values(router.Route)) |route| most = @max(most, bodyLimit(route));

    break :blk most;
};

const json_content_type: std.http.Header = .{ .name = "content-type", .value = "application/json" };

const max_sealed_answer_bytes = 256;

const max_driver_record_bytes = "{\"controllerId\":\"\",\"controllerName\":\"\"}".len +
    6 * (credentials.max_controller_id_bytes + credentials.max_controller_name_bytes);

const AnswerSeal = struct {
    ad: []const u8,
    token: credentials.Token,
};

const reject_timeout_ms = 1_000;

const max_logged_target_bytes = 128;

const log_name = "server";

// MAX_CONCURRENT_REQUESTS_PER_HOST (4) in Valdi's DefaultHTTPRequestManager.kt, which matches
// NSURLSession on iOS, plus the one connection the app's media uploader holds
const phone_connections = 4 + 1;

const connections_per_peer = 8;

const connections_total = credentials.max_controllers * phone_connections + connections_per_peer;

const max_refused_outside = 32;

pub const Options = struct {
    max_connections: usize = connections_total,
    max_connections_per_peer: usize = connections_per_peer,
    max_body_bytes: u64 = 1024 * 1024,
    idle_timeout_ms: i32 = 30_000,
    head_timeout_ms: i32 = 5_000,
    write_timeout_ms: i32 = 30_000,
    handler_timeout_ms: u64 = 28_000,
    handler: bridge.Handler = .{},
    media: ?*media_store.Store = null,
    stream_key: *stream_key.StreamKey = &stream_key.shared,
};

pub const ListenError = net.IpAddress.ListenError;

pub const Server = struct {
    connections: admission.Connections(connections_total),
    connections_mutex: std.Io.Mutex,
    driver: driver.Driver,
    io: std.Io,
    listener: net.Server,
    options: Options,
    pair_gate: pair.Gate,
    refused_outside: admission.Refused(max_refused_outside),
    replay_guard: replay_guard.ReplayGuard,
    running: std.atomic.Value(bool),

    pub fn listen(io: std.Io, address: *const net.IpAddress, options: Options) ListenError!Server {
        var boot: wire_crypto.BootId = undefined;
        io.random(&boot);

        return .{
            .connections = .{},
            .connections_mutex = .init,
            .driver = .{},
            .io = io,
            // Without reuse_address the previous run's sockets hold the port through TIME_WAIT,
            // so a restarted daemon cannot rebind for about a minute.
            .listener = try net.IpAddress.listen(address, io, .{
                .mode = .stream,
                .reuse_address = true,
            }),
            .options = options,
            .pair_gate = .{},
            .refused_outside = .{},
            .replay_guard = .init(boot),
            .running = .init(true),
        };
    }

    /// Connection threads are detached and hold `self` until they release their connection, so
    /// without this wait a teardown frees the listener under one still using it.
    pub fn deinit(self: *Server) void {
        while (self.openConnections() != 0) std.Thread.yield() catch {};

        self.listener.deinit(self.io);
    }

    pub fn port(self: *const Server) u16 {
        return self.listener.socket.address.getPort();
    }

    pub fn run(self: *Server) void {
        while (true) {
            const stream = self.listener.accept(self.io) catch |err| switch (err) {
                error.ConnectionAborted, error.ProtocolFailure, error.BlockedByFirewall => continue,
                else => return,
            };

            if (!self.running.load(.acquire)) {
                stream.close(self.io);
                return;
            }

            if (!admission.admits(stream.socket.address)) {
                self.refuseOutside(stream);
                continue;
            }

            const peer = admission.peerOf(stream.socket.address);

            switch (self.takeConnection(peer)) {
                .taken => {},
                .full => {
                    self.reject(stream);
                    continue;
                },
                .peer_full => {
                    var address_buffer: [64]u8 = undefined;
                    const address = std.mem.print(&address_buffer, "{f}", .{stream.socket.address}) catch "unknown";

                    log.warn(log_name, "refused a connection beyond its address's share {f}", .{log.fields(.{ .address = address })});
                    self.reject(stream);
                    continue;
                },
            }

            const thread = std.Thread.spawn(.{}, serve, .{ self, stream }) catch {
                self.releaseConnection(peer);
                stream.close(self.io);
                continue;
            };

            thread.detach();
        }
    }

    /// Callable from any thread. Wakes `accept` by connecting to our own listener, because
    /// `shutdown` on a listening socket does nothing on Darwin and `std.Io.net` has no unix
    /// family for a socketpair.
    pub fn stop(self: *Server) void {
        self.running.store(false, .release);

        const stream = net.IpAddress.connect(
            &self.listener.socket.address,
            self.io,
            .{ .mode = .stream },
        ) catch return;

        stream.close(self.io);
    }

    fn crossBridge(
        self: *Server,
        request: *std.http.Server.Request,
        route: router.Route,
        target: []const u8,
        body: []const u8,
        answer_seal: ?AnswerSeal,
    ) !u16 {
        const dispatch = self.options.handler.dispatch orelse {
            log.err(log_name, "no handler attached {f}", .{log.fields(.{ .route = @tagName(route) })});
            return problem.response(request, problem.unavailable, .{ .keep_alive = false });
        };

        const id = bridge.pending.claim(self.io) orelse {
            log.warn(log_name, "no free slot to answer in {f}", .{log.fields(.{ .route = @tagName(route) })});
            return problem.response(request, problem.unavailable, .{ .keep_alive = false });
        };
        defer bridge.pending.release(self.io, id);

        dispatch(
            self.options.handler.context,
            id,
            @backingInt(route),
            target.ptr,
            target.len,
            body.ptr,
            body.len,
        );

        const answer = bridge.pending.awaitResponse(self.io, id, self.options.handler_timeout_ms) orelse {
            log.warn(log_name, "handler did not answer {f}", .{log.fields(.{ .route = @tagName(route) })});
            return problem.response(request, problem.handler_timeout, .{ .keep_alive = false });
        };

        // A handler names its failure with a status and nothing more, so the problem is rendered
        // here rather than hand-rolled on the other side of the bridge. A status with no problem of
        // its own is `internal`, since a handler failing in a way this table does not know about is
        // a daemon bug rather than something to describe to a caller.
        if (answer.status >= 400) {
            const failure = switch (answer.status) {
                400 => problem.malformed_body,
                409 => problem.media_server_id_mismatch,
                422 => problem.media_server_user_mismatch,
                501 => problem.not_implemented,
                503 => problem.unavailable,
                else => problem.internal,
            };

            return problem.response(request, failure, .{});
        }

        if (answer_seal) |seal| return self.respondSealed(request, answer.status, answer.body, seal);

        try request.respond(answer.body, .{
            .status = @fromBackingInt(@intCast(answer.status)),
            .extra_headers = &.{json_content_type},
        });

        return answer.status;
    }

    fn openConnections(self: *Server) usize {
        self.connections_mutex.lockUncancelable(self.io);
        defer self.connections_mutex.unlock(self.io);

        return self.connections.len;
    }

    fn refuseOutside(self: *Server, stream: net.Stream) void {
        var address_buffer: [64]u8 = undefined;
        const address = std.mem.print(&address_buffer, "{f}", .{stream.socket.address}) catch "unknown";
        const where = log.fields(.{ .address = address });

        switch (self.refused_outside.refuse(admission.peerOf(stream.socket.address))) {
            .first => log.warn(log_name, "refused a connection from outside allowedNetworks {f}", .{where}),
            .repeat => log.debug(log_name, "refused a connection from outside allowedNetworks {f}", .{where}),
        }

        stream.close(self.io);
    }

    fn reject(self: *Server, stream: net.Stream) void {
        defer stream.close(self.io);

        setTimeout(stream, .send, reject_timeout_ms) catch return;

        var out_buffer: [problem.max_bytes * 2]u8 = undefined;
        var writer = stream.writer(self.io, &out_buffer);

        writeProblem(&writer.interface, problem.busy);
    }

    fn releaseConnection(self: *Server, peer: admission.Peer) void {
        self.connections_mutex.lockUncancelable(self.io);
        defer self.connections_mutex.unlock(self.io);

        self.connections.release(peer);
    }

    fn respond(
        self: *Server,
        request: *std.http.Server.Request,
        reader: *socket_reader.Reader,
        key: rate_limit.Key,
        target: []const u8,
    ) !u16 {
        if (request.head.transfer_encoding == .chunked) {
            return problem.response(request, problem.length_required, .{ .keep_alive = false });
        }

        const outcome = router.resolve(request.head.method, request.head.target);
        const is_upload = outcome == .route and outcome.route == .media;

        if (!is_upload and (request.head.content_length orelse 0) > self.options.max_body_bytes) {
            return problem.response(request, problem.body_too_large, .{ .keep_alive = false });
        }

        switch (outcome) {
            .route => |route| switch (route) {
                .hello => {
                    try hello.respond(request);
                    return 200;
                },
                else => {
                    // Every check here runs before the body is read, so a rejection goes out ahead
                    // of the `100 Continue` that would invite the upload it is meant to prevent.
                    if (!api_version.accepted(request)) {
                        return problem.response(request, api_version.unsupported, .{ .keep_alive = false });
                    }

                    var verified_request: ?credentials.Verified = null;

                    if (router.requiresToken(route)) {
                        const verified = credentials.verify(self.io, request) orelse {
                            return problem.response(request, problem.invalid_token, .{ .keep_alive = false });
                        };

                        const now_ms: u64 = @intCast(nowMs(self.io));
                        switch (self.replay_guard.admit(self.io, now_ms, verified.signature)) {
                            .fresh => {},
                            .stale => return refuseStale(request, self.replay_guard.boot, now_ms, verified),
                            .replayed => return problem.response(request, problem.replayed_request, .{ .keep_alive = false }),
                            .full => return problem.response(request, problem.busy, .{ .keep_alive = false }),
                        }

                        verified_request = verified;
                    }

                    if (router.requiresDriver(route)) {
                        const controller = &verified_request.?.controller;

                        switch (self.driver.check(self.io, controller)) {
                            .admitted => {},
                            .now_driving => |change| {
                                defer change.release(self.io);
                                self.tellDriver(controller);
                            },
                            .in_use => |driving| return problem.response(request, problem.playerTaken(driving.name()), .{ .keep_alive = false }),
                        }
                    }

                    if (route == .media) return self.serveMedia(request, reader, verified_request.?.signature.body);

                    const limit = bodyLimit(route);
                    if ((request.head.content_length orelse 0) > limit) {
                        return problem.response(request, problem.body_too_large, .{ .keep_alive = false });
                    }

                    // Reading the body invalidates every string in the head, so nothing may read
                    // one after this point. `target` is already a copy taken by `serve`.
                    var body_buffer: [max_route_body_bytes]u8 = undefined;
                    const body = readBody(request, body_buffer[0..limit]) catch |err| {
                        if (err == error.HttpExpectationFailed) return err;

                        return problem.response(request, problem.incomplete_body, .{ .keep_alive = false });
                    };

                    if (verified_request) |verified| {
                        var digest: wire_crypto.BodyHash = undefined;
                        std.crypto.hash.sha2.Sha256.hash(body, &digest, .{});

                        if (!std.mem.eql(u8, &digest, &verified.signature.body)) {
                            return problem.response(request, problem.invalid_token, .{});
                        }
                    }

                    if (route == .pair) return self.servePair(request, key, body);
                    if (route == .pair_confirm) return self.servePairConfirm(request, key, target, body);
                    if (route == .command) return self.serveCommand(request, target, body, verified_request.?);
                    if (route == .driver) return self.serveDriver(request, &verified_request.?.controller);
                    if (route == .media_server) return self.serveMediaServer(request, target, body, verified_request.?);
                    if (route == .cache_window) return self.serveCacheWindow(request, target, body);
                    if (route == .stream_key) return self.serveStreamKey(request, verified_request.?);

                    if (route == .state) {
                        _ = state.since(target) catch {
                            return problem.response(request, problem.malformed_body, .{});
                        };
                    }

                    return self.crossBridge(request, route, target, body, null);
                },
            },
            .method_not_allowed => return problem.response(request, problem.method_not_allowed, .{ .keep_alive = false }),
            .not_found => return problem.response(request, problem.not_found, .{ .keep_alive = false }),
        }
    }

    fn respondSealed(
        self: *Server,
        request: *std.http.Server.Request,
        status: u16,
        plaintext: []const u8,
        seal: AnswerSeal,
    ) !u16 {
        if (plaintext.len > max_sealed_answer_bytes) {
            log.warn(log_name, "answer too large to seal {f}", .{log.fields(.{ .bytes = plaintext.len })});
            return problem.response(request, problem.internal, .{});
        }

        var nonce: wire_crypto.SealNonce = undefined;
        self.io.randomSecure(&nonce) catch return problem.response(request, problem.internal, .{});

        var sealed_buffer: [max_sealed_answer_bytes + wire_crypto.seal_overhead]u8 = undefined;
        const sealed = sealed_buffer[0 .. plaintext.len + wire_crypto.seal_overhead];
        wire_crypto.seal(sealed, plaintext, seal.ad, nonce, seal.token);

        var encoded: [std.base64.standard.Encoder.calcSize(sealed_buffer.len)]u8 = undefined;
        var answer_buffer: [encoded.len + "{\"sealed\":\"\"}".len]u8 = undefined;
        const answer = std.mem.print(
            &answer_buffer,
            "{{\"sealed\":\"{s}\"}}",
            .{std.base64.standard.Encoder.encode(&encoded, sealed)},
        ) catch unreachable;

        try request.respond(answer, .{
            .status = @fromBackingInt(@intCast(status)),
            .extra_headers = &.{json_content_type},
        });

        return status;
    }

    fn serve(self: *Server, stream: net.Stream) void {
        const peer = admission.peerOf(stream.socket.address);

        defer {
            discardPending(stream);
            stream.close(self.io);
            self.releaseConnection(peer);
        }

        // Only the send side takes a socket timeout. The read deadline is `socket_reader`'s poll,
        // because SO_RCVTIMEO surfaces as EAGAIN and std.Io treats that as a programmer bug.
        setTimeout(stream, .send, self.options.write_timeout_ms) catch return;

        var head_buffer: [head_buffer_bytes]u8 = undefined;
        var out_buffer: [4 * 1024]u8 = undefined;
        var reader: socket_reader.Reader = .init(
            stream.socket.handle,
            &head_buffer,
            self.options.head_timeout_ms,
        );
        var writer = stream.writer(self.io, &out_buffer);

        var http: std.http.Server = .init(&reader.interface, &writer.interface);
        var head_wait_ms = self.options.head_timeout_ms;

        while (self.running.load(.acquire)) {
            if (!socket_reader.waitReadable(stream.socket.handle, head_wait_ms)) return;

            var request = http.receiveHead() catch |err| return oversizeReply(&http, err);

            // fuzz tests found std's HeadParser can end a head at `\r\n`, one byte, `\r\n`,
            // no blank line `iterateHeaders` then unwraps a line ending that isn't there and panics.
            // this guard prevents a requested crafted like that from causing a crash.
            if (!std.mem.endsWith(u8, request.head_buffer, "\r\n\r\n")) return;

            if (request.head.content_length == null and request.head.transfer_encoding == .none) {
                request.head.content_length = 0;
            }

            var target_buffer: [max_logged_target_bytes]u8 = undefined;
            const method = @tagName(request.head.method);
            const target = clamped(&target_buffer, request.head.target);

            // An unrecognised `Expect` fails before anything is written, so the connection is
            // still owed an answer rather than a silent close. Clearing it is what lets that
            // answer go out the normal way: `respondUnflushed` tries to meet the expectation
            // again otherwise, and `readerExpectNone` documents null as how a caller says it has
            // handled one itself.
            const status = self.respond(&request, &reader, peer, target) catch |err| {
                if (err != error.HttpExpectationFailed) return;

                request.head.expect = null;
                const refused = problem.response(&request, problem.expectation_failed, .{
                    .keep_alive = false,
                }) catch return;

                log.info(log_name, "{s} {s} {f}", .{ method, target, log.fields(.{ .status = refused }) });
                return;
            };

            log.info(log_name, "{s} {s} {f}", .{ method, target, log.fields(.{ .status = status }) });

            if (!request.head.keep_alive or http.reader.state == .closing) return;

            head_wait_ms = self.options.idle_timeout_ms;
        }
    }

    fn serveCacheWindow(
        self: *Server,
        request: *std.http.Server.Request,
        target: []const u8,
        body: []const u8,
    ) !u16 {
        const store = self.options.media orelse {
            return problem.response(request, problem.unavailable, .{});
        };

        var scratch: [cache_window.max_body_bytes]u8 = undefined;
        const ids = cache_window.parse(&scratch, body) catch {
            return problem.response(request, problem.malformed_body, .{});
        };

        var held_buffer: [media_store.max_window_tracks][]const u8 = undefined;
        const held = store.setWindow(ids, &held_buffer) catch |err| {
            log.warn(log_name, "could not apply a cache window {f}", .{log.fields(.{ .err = @errorName(err) })});
            return problem.response(request, problem.internal, .{});
        };

        if (!self.tellBridge(.cache_window, target, body)) {
            log.warn(log_name, "the handler didn't take a cache window", .{});
        }

        var answer_buffer: [cache_window.max_body_bytes]u8 = undefined;
        const answer = std.mem.print(&answer_buffer, "{f}", .{std.json.fmt(.{ .held = held }, .{})}) catch {
            return problem.response(request, problem.internal, .{});
        };

        try request.respond(answer, .{ .extra_headers = &.{json_content_type} });

        return 200;
    }

    /// The parsed shape is not carried across the bridge: TypeScript needs the object anyway, and
    /// the body it already receives is the one source. This is the gate, not the decoder.
    fn serveCommand(
        self: *Server,
        request: *std.http.Server.Request,
        target: []const u8,
        body: []const u8,
        verified: credentials.Verified,
    ) !u16 {
        var opening: [2 * sealed_body.bodyBytes(command.max_body_bytes)]u8 = undefined;
        var plaintext_buffer: [command.max_body_bytes]u8 = undefined;

        const plaintext = sealed_body.open(&opening, &plaintext_buffer, body, "POST /command", verified.token) catch {
            return problem.response(request, problem.malformed_body, .{});
        };

        var scratch: [command.parse_bytes]u8 = undefined;

        _ = command.parse(&scratch, plaintext) catch {
            return problem.response(request, problem.malformed_body, .{});
        };

        return self.crossBridge(request, .command, target, plaintext, null);
    }

    fn serveDriver(self: *Server, request: *std.http.Server.Request, controller: *const credentials.Controller) !u16 {
        const key = stream_key.make(self.io) catch |err| {
            log.warn(log_name, "could not make a stream key {f}", .{log.fields(.{ .err = @errorName(err) })});
            return problem.response(request, problem.internal, .{});
        };

        const change = self.driver.takeOver(self.io, controller);
        defer change.release(self.io);

        self.options.stream_key.replace(self.io, key);
        self.tellDriver(controller);

        try request.respond("", .{ .status = .no_content, .transfer_encoding = .none });

        return 204;
    }

    /// As `serveCommand`, the parsed shape is not carried across the bridge: TypeScript needs the
    /// object anyway, and the body it already receives is the one source.
    fn serveMediaServer(
        self: *Server,
        request: *std.http.Server.Request,
        target: []const u8,
        body: []const u8,
        verified: credentials.Verified,
    ) !u16 {
        var opening: [2 * sealed_body.bodyBytes(media_server.max_body_bytes)]u8 = undefined;
        var plaintext_buffer: [media_server.max_body_bytes]u8 = undefined;

        const plaintext = sealed_body.open(&opening, &plaintext_buffer, body, "PUT /media-server", verified.token) catch {
            return problem.response(request, problem.malformed_body, .{});
        };

        var scratch: [media_server.max_body_bytes]u8 = undefined;

        _ = media_server.parse(&scratch, plaintext) catch {
            return problem.response(request, problem.malformed_body, .{});
        };

        return self.crossBridge(request, .media_server, target, plaintext, null);
    }

    fn serveMedia(
        self: *Server,
        request: *std.http.Server.Request,
        reader: *socket_reader.Reader,
        signed_body: wire_crypto.BodyHash,
    ) !u16 {
        const store = self.options.media orelse {
            return problem.response(request, problem.unavailable, .{ .keep_alive = false });
        };

        const id = router.mediaTrackId(request.head.target);
        if (!media_store.isTrackId(id)) {
            return problem.response(request, problem.not_found, .{ .keep_alive = false });
        }

        const length = request.head.content_length orelse 0;
        if (length == 0) {
            return problem.response(request, problem.malformed_body, .{ .keep_alive = false });
        }

        var upload = store.reserve(id, length) catch |err| {
            const refusal = switch (err) {
                error.NotInWindow => problem.not_in_window,
                error.LargerThanCache => problem.body_too_large,
                error.CacheFull => problem.insufficient_storage,
                else => problem.internal,
            };

            return problem.response(request, refusal, .{ .keep_alive = false });
        };

        reader.timeout_ms = self.options.idle_timeout_ms;
        defer reader.timeout_ms = self.options.head_timeout_ms;

        var transfer_buffer: [4 * 1024]u8 = undefined;
        const body = request.readerExpectContinue(&transfer_buffer) catch |err| {
            upload.abandon();
            return err;
        };

        var file_buffer: [64 * 1024]u8 = undefined;
        var file_writer = upload.file.writer(store.io, &file_buffer);
        var hash_buffer: [4 * 1024]u8 = undefined;
        var hashed = file_writer.interface.hashed(std.crypto.hash.sha2.Sha256.init(.{}), &hash_buffer);

        body.streamExact64(&hashed.writer, length) catch |err| {
            upload.abandon();

            const refusal = if (err == error.WriteFailed) writeRefusal(file_writer.err) else problem.incomplete_body;
            return problem.response(request, refusal, .{ .keep_alive = false });
        };

        hashed.writer.flush() catch {
            upload.abandon();
            return problem.response(request, writeRefusal(file_writer.err), .{ .keep_alive = false });
        };

        file_writer.interface.flush() catch {
            upload.abandon();
            return problem.response(request, writeRefusal(file_writer.err), .{ .keep_alive = false });
        };

        if (!std.mem.eql(u8, &hashed.hasher.finalResult(), &signed_body)) {
            upload.abandon();
            return problem.response(request, problem.invalid_token, .{ .keep_alive = false });
        }

        const stored = upload.commit() catch |err| {
            log.warn(log_name, "could not store an upload {f}", .{log.fields(.{ .err = @errorName(err) })});
            return problem.response(request, problem.internal, .{});
        };

        switch (stored) {
            .created => {
                try request.respond("", .{ .status = .created });
                return 201;
            },
            .replaced => {
                try request.respond("", .{ .status = .no_content, .transfer_encoding = .none });
                return 204;
            },
        }
    }

    fn servePair(self: *Server, request: *std.http.Server.Request, key: rate_limit.Key, body: []const u8) !u16 {
        const held = self.pair_gate.acquire(self.io);
        const started = pair.start(held, nowMs(self.io), wallMs(self.io), key, body);
        held.release();

        const share = switch (started) {
            .problem => |value| return problem.response(request, value, .{}),
            .share => |value| value,
        };

        var answer_buffer: [128]u8 = undefined;
        const answer = std.mem.print(&answer_buffer, "{{\"share\":\"{s}\"}}", .{&std.fmt.bytesToHex(share, .lower)}) catch
            unreachable;

        try request.respond(answer, .{ .extra_headers = &.{json_content_type} });

        return 200;
    }

    fn servePairConfirm(
        self: *Server,
        request: *std.http.Server.Request,
        key: rate_limit.Key,
        target: []const u8,
        body: []const u8,
    ) !u16 {
        const held = self.pair_gate.acquire(self.io);
        const confirmed = pair.confirm(held, nowMs(self.io), key, body);
        held.release();

        const paired = switch (confirmed) {
            .paired => |value| value,
            .problem => |value| return problem.response(request, value, .{}),
        };

        var record_buffer: [pair.max_body_bytes]u8 = undefined;
        const record = std.mem.print(&record_buffer, "{f}", .{std.json.fmt(.{
            .controllerId = paired.controller.id(),
            .controllerName = paired.controller.name(),
            .token = &paired.token,
        }, .{})}) catch unreachable;

        if (!self.tellBridge(.pair_confirm, target, record)) {
            log.warn(log_name, "the handler didn't keep a paired controller", .{});
            return problem.response(request, problem.internal, .{});
        }

        var answer_buffer: [256]u8 = undefined;
        const answer = std.mem.print(
            &answer_buffer,
            "{{\"confirmation\":\"{s}\"}}",
            .{&std.fmt.bytesToHex(paired.confirmation, .lower)},
        ) catch unreachable;

        try request.respond(answer, .{ .extra_headers = &.{json_content_type} });

        return 200;
    }

    fn serveStreamKey(self: *Server, request: *std.http.Server.Request, verified: credentials.Verified) !u16 {
        const key = self.options.stream_key.get(self.io) orelse {
            return problem.response(request, problem.unavailable, .{});
        };

        var ad_buffer: [64]u8 = undefined;
        const ad = std.mem.print(
            &ad_buffer,
            "GET /stream-key {s}",
            .{&std.fmt.bytesToHex(verified.signature.nonce, .lower)},
        ) catch unreachable;

        var answer_buffer: [max_sealed_answer_bytes]u8 = undefined;
        const answer = std.mem.print(&answer_buffer, "{f}", .{std.json.fmt(.{ .key = &key }, .{})}) catch unreachable;

        return self.respondSealed(request, 200, answer, .{ .ad = ad, .token = verified.token });
    }

    fn takeConnection(self: *Server, peer: admission.Peer) admission.Taken {
        self.connections_mutex.lockUncancelable(self.io);
        defer self.connections_mutex.unlock(self.io);

        return self.connections.take(peer, self.options.max_connections, self.options.max_connections_per_peer);
    }

    fn tellBridge(self: *Server, route: router.Route, target: []const u8, body: []const u8) bool {
        const dispatch = self.options.handler.dispatch orelse return false;
        const id = bridge.pending.claim(self.io) orelse return false;
        defer bridge.pending.release(self.io, id);

        dispatch(self.options.handler.context, id, @backingInt(route), target.ptr, target.len, body.ptr, body.len);

        const answer = bridge.pending.awaitResponse(self.io, id, self.options.handler_timeout_ms) orelse return false;

        return answer.status < 400;
    }

    fn tellDriver(self: *Server, controller: *const credentials.Controller) void {
        var record_buffer: [max_driver_record_bytes]u8 = undefined;
        const record = std.mem.print(&record_buffer, "{f}", .{std.json.fmt(.{
            .controllerId = controller.id(),
            .controllerName = controller.name(),
        }, .{})}) catch unreachable;

        if (!self.tellBridge(.driver, "/driver", record)) {
            log.warn(log_name, "the handler didn't take the driver", .{});
        }
    }
};

fn nowMs(io: std.Io) i64 {
    return @intCast(@divTrunc(std.Io.Clock.boot.now(io).nanoseconds, std.time.ns_per_ms));
}

fn wallMs(io: std.Io) i64 {
    return @intCast(@divTrunc(std.Io.Clock.real.now(io).nanoseconds, std.time.ns_per_ms));
}

fn refuseStale(
    request: *std.http.Server.Request,
    boot: wire_crypto.BootId,
    now_ms: u64,
    verified: credentials.Verified,
) !u16 {
    const mac = wire_crypto.staleRefusalMac(verified.token, boot, now_ms, verified.signature.nonce);
    const boot_hex = std.fmt.bytesToHex(boot, .lower);
    const mac_hex = std.fmt.bytesToHex(mac, .lower);

    return problem.response(request, problem.staleRequest(&boot_hex, now_ms, &mac_hex), .{ .keep_alive = false });
}

fn bodyLimit(route: router.Route) usize {
    return switch (route) {
        .hello => 0,
        .pair => pair.max_body_bytes,
        .command => sealed_body.bodyBytes(command.max_body_bytes),
        .state => unrouted_body_bytes,
        .media_server => sealed_body.bodyBytes(media_server.max_body_bytes),
        .stream_key => unrouted_body_bytes,
        .media => 0,
        .cache_window => cache_window.max_body_bytes,
        .pair_confirm => pair.max_body_bytes,
        .driver => 0,
    };
}

/// The returned slice points into `buffer` and lives as long as the caller's frame.
/// `readerExpectContinue` answers an `Expect` before anything else is written, which keeps a
/// rejection ahead of the upload it is meant to prevent.
fn readBody(request: *std.http.Server.Request, buffer: []u8) ![]const u8 {
    const length = request.head.content_length orelse 0;
    const reader = try request.readerExpectContinue(buffer);

    return if (length == 0) "" else reader.take(@intCast(length));
}

fn writeRefusal(err: ?std.Io.File.Writer.Error) problem.Problem {
    const cause = err orelse return problem.internal;

    log.warn(log_name, "could not write an upload {f}", .{log.fields(.{ .err = @errorName(cause) })});

    return if (cause == error.NoSpaceLeft) problem.insufficient_storage else problem.internal;
}

fn discardPending(stream: net.Stream) void {
    var scratch: [4 * 1024]u8 = undefined;
    var unbuffered: [0]u8 = .{};
    var reader: socket_reader.Reader = .init(stream.socket.handle, &unbuffered, 0);
    var remaining: usize = 64 * 1024;

    while (remaining > 0) {
        var data: [1][]u8 = .{&scratch};
        const read = reader.interface.readVec(&data) catch return;

        if (read == 0) return;

        remaining -|= read;
    }
}

/// `run` blocks, so the C ABI owns a thread for it. A handle rather than a singleton, so start
/// and stop can be tested in a loop.
const Hosted = struct {
    server: Server,
    thread: std.Thread,
};

var media: ?media_store.Store = null;

var fetcher: ?media_fetcher.Fetcher = null;

export fn atolla_http_start(
    host: [*]const u8,
    host_len: usize,
    port: u16,
    dispatch: ?bridge.Dispatch,
    context: ?*anyopaque,
) ?*Hosted {
    const address = net.IpAddress.parseIp4(host[0..host_len], port) catch return null;
    const hosted = std.heap.c_allocator.create(Hosted) catch return null;

    hosted.server = Server.listen(
        std.Io.Threaded.global_single_threaded.io(),
        &address,
        .{
            .handler = .{ .context = context, .dispatch = dispatch },
            .media = if (media) |*store| store else null,
        },
    ) catch {
        std.heap.c_allocator.destroy(hosted);
        return null;
    };

    hosted.thread = std.Thread.spawn(.{}, Server.run, .{&hosted.server}) catch {
        hosted.server.deinit();
        std.heap.c_allocator.destroy(hosted);
        return null;
    };

    return hosted;
}

export fn atolla_http_set_log_colour(on: bool) void {
    log.setColour(on);
}

export fn atolla_http_set_log_level(level: u8) void {
    log.setLevel(log.Level.fromInt(level) orelse return);
}

export fn atolla_http_set_hello_body(bytes: [*]const u8, len: usize) bool {
    hello.set(bytes[0..len]) catch return false;

    return true;
}

export fn atolla_http_set_pairing_code_path(bytes: [*]const u8, len: usize) bool {
    pair.setCodePath(bytes[0..len]) catch return false;

    return true;
}

export fn atolla_http_set_controllers_path(bytes: [*]const u8, len: usize) bool {
    credentials.setControllersPath(bytes[0..len]) catch return false;

    return true;
}

export fn atolla_http_set_allowed_networks(bytes: [*]const u8, len: usize) bool {
    return admission.setAllowedNetworks(bytes[0..len]);
}

export fn atolla_http_set_media(path: [*]const u8, path_len: usize, capacity: u64) bool {
    const io = std.Io.Threaded.global_single_threaded.io();

    if (fetcher) |*running| running.stop();
    fetcher = null;
    if (media) |*store| store.close();

    media = media_store.Store.open(io, path[0..path_len], capacity) catch {
        media = null;
        return false;
    };

    fetcher = @as(media_fetcher.Fetcher, undefined);
    fetcher.?.start(std.heap.c_allocator, io, &media.?) catch {
        fetcher = null;
        return false;
    };

    return true;
}

export fn atolla_http_set_fetch_list(bytes: [*]const u8, len: usize) bool {
    const running = if (fetcher) |*held| held else return false;

    running.setListFromJson(bytes[0..len]) catch return false;

    return true;
}

export fn atolla_http_port(hosted: *Hosted) u16 {
    return hosted.server.port();
}

export fn atolla_http_stop(hosted: *Hosted) void {
    hosted.server.stop();
    hosted.thread.join();
    hosted.server.deinit();

    std.heap.c_allocator.destroy(hosted);
}

fn clamped(buffer: []u8, text: []const u8) []const u8 {
    const length = @min(buffer.len, text.len);
    @memcpy(buffer[0..length], text[0..length]);

    return buffer[0..length];
}

/// The same JSON body as any other answer, with the status line and headers framed by hand because
/// these two have no parsed request to respond through: the head never arrived intact, or the
/// connection was refused before one was read at all.
fn writeProblem(out: *std.Io.Writer, value: problem.Problem) void {
    const status: std.http.Status = @fromBackingInt(@intCast(value.status));

    var body_buffer: [problem.max_bytes]u8 = undefined;
    const body = problem.render(&body_buffer, value);

    var retry_buffer: [32]u8 = undefined;
    const retry = if (value.retryAfterSeconds) |seconds|
        std.mem.print(&retry_buffer, "retry-after: {d}\r\n", .{seconds}) catch ""
    else
        "";

    out.print(
        "HTTP/1.1 {d} {s}\r\ncontent-type: {s}\r\ncontent-length: {d}\r\n{s}connection: close\r\n\r\n{s}",
        .{ value.status, status.phrase() orelse "", problem.content_type.value, body.len, retry, body },
    ) catch return;

    out.flush() catch return;
}

fn oversizeReply(http: *std.http.Server, err: std.http.Server.ReceiveHeadError) void {
    if (err != error.HttpHeadersOversize) return;

    writeProblem(http.out, problem.headers_too_large);
}

fn setTimeout(stream: net.Stream, comptime direction: enum { receive, send }, milliseconds: i32) !void {
    const option = switch (direction) {
        .receive => std.posix.SO.RCVTIMEO,
        .send => std.posix.SO.SNDTIMEO,
    };

    const timeout: std.posix.timeval = .{
        .sec = @divTrunc(milliseconds, 1000),
        .usec = @rem(milliseconds, 1000) * 1000,
    };

    return std.posix.setsockopt(
        stream.socket.handle,
        std.posix.SOL.SOCKET,
        option,
        std.mem.asBytes(&timeout),
    );
}

const testing = std.testing;
const fuzz_corpus = @import("fuzz_corpus.zig");

const test_options: Options = .{
    .idle_timeout_ms = 1_000,
    .head_timeout_ms = 1_000,
    .write_timeout_ms = 1_000,
};

const Harness = struct {
    controllers: testing.TmpDir,
    server: *Server,
    thread: std.Thread,

    /// The daemon under test has one controller paired, so a route behind the token gate can be
    /// reached by sending `signatureLine` and refused by leaving it out.
    fn start(server: *Server) !Harness {
        var controllers = testing.tmpDir(.{});

        try controllers.dir.writeFile(testing.io, .{
            .sub_path = "controllers",
            .data = paired_controller,
        });

        var buffer: [std.Io.Dir.max_path_bytes]u8 = undefined;
        try credentials.setControllersPath(try std.mem.print(
            &buffer,
            ".zig-cache/tmp/{s}/controllers",
            .{controllers.sub_path},
        ));

        return .{
            .controllers = controllers,
            .server = server,
            .thread = try std.Thread.spawn(.{}, Server.run, .{server}),
        };
    }

    fn stop(self: *Harness) void {
        self.server.stop();
        self.thread.join();
        self.controllers.cleanup();
    }
};

fn testIo() std.Io {
    return std.Io.Threaded.global_single_threaded.io();
}

fn testServer(server: *Server, options: Options) !void {
    const address: net.IpAddress = .{ .ip4 = .loopback(0) };
    server.* = try .listen(testIo(), &address, options);
}

const Connection = struct {
    io: std.Io,
    read_buffer: [4 * 1024]u8 = undefined,
    reader: net.Stream.Reader = undefined,
    response: [4 * 1024]u8 = undefined,
    response_len: usize = 0,
    stream: net.Stream,
    write_buffer: [1024]u8 = undefined,

    fn open(port: u16) !*Connection {
        const connection = try testing.allocator.create(Connection);
        const address: net.IpAddress = .{ .ip4 = .loopback(port) };

        connection.* = .{
            .io = testIo(),
            .response_len = 0,
            .stream = try net.IpAddress.connect(&address, testIo(), .{ .mode = .stream }),
        };
        connection.reader = connection.stream.reader(connection.io, &connection.read_buffer);

        return connection;
    }

    fn close(self: *Connection) void {
        self.stream.close(self.io);
        testing.allocator.destroy(self);
    }

    fn closeWithoutTimeWait(self: *Connection) void {
        const linger: extern struct { onoff: c_int, seconds: c_int } = .{ .onoff = 1, .seconds = 0 };
        _ = std.posix.system.setsockopt(self.stream.socket.handle, std.posix.SOL.SOCKET, std.posix.SO.LINGER, std.mem.asBytes(&linger), @sizeOf(@TypeOf(linger)));

        self.stream.shutdown(self.io, .send) catch {};
        _ = self.reader.interface.discardRemaining() catch {};

        self.close();
    }

    fn send(self: *Connection, raw: []const u8) !void {
        var writer = self.stream.writer(self.io, &self.write_buffer);

        try writer.interface.writeAll(raw);
        try writer.interface.flush();
    }

    fn status(self: *Connection) !u16 {
        const line = try self.reader.interface.takeDelimiterInclusive('\n');

        var parts = std.mem.splitScalar(u8, line, ' ');
        _ = parts.next();
        const code = try std.fmt.parseInt(u16, parts.next() orelse return error.NoStatus, 10);

        var body_bytes: usize = 0;
        while (true) {
            const header = std.mem.trimEnd(u8, try self.reader.interface.takeDelimiterInclusive('\n'), "\r\n");
            if (header.len == 0) break;

            if (std.ascii.startsWithIgnoreCase(header, "content-length:")) {
                body_bytes = try std.fmt.parseInt(usize, std.mem.trim(u8, header["content-length:".len..], " "), 10);
            }
        }

        try self.reader.interface.discardAll(body_bytes);

        return code;
    }

    /// Searches the raw answer rather than parsing it, so a header and a body member match the same
    /// way. The answer is read once and kept, so asking twice does not find the stream drained.
    /// Cannot be mixed with `status`, which reads the same response.
    fn contains(self: *Connection, text: []const u8) !bool {
        return std.mem.find(u8, try self.answer(), text) != null;
    }

    fn body(self: *Connection) ![]const u8 {
        const raw = try self.answer();
        const head_end = std.mem.find(u8, raw, "\r\n\r\n") orelse return error.NoBody;

        return raw[head_end + "\r\n\r\n".len ..];
    }

    fn answer(self: *Connection) ![]const u8 {
        if (self.response_len == 0) {
            var unbuffered: [0]u8 = .{};
            var reader = self.stream.reader(self.io, &unbuffered);
            var data: [1][]u8 = .{&self.response};

            self.response_len = try reader.interface.readVec(&data);
        }

        return self.response[0..self.response_len];
    }
};

const pairing_code = "19524002";

const pairing_identities = [_][]const u8{ "controller-1", "Lounge tablet", "kitchen" };

const valid_pair_body =
    \\{"controllerId":"controller-1","controllerName":"Lounge tablet",
    \\ "sessionId":"5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a",
    \\ "share":"e2f2ae0a6abc4e71a884a961c500515f58e30b6aa582dd8db6a65945e08d2d76"}
;

const valid_pair_confirm_body =
    \\{"confirmation":"00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000",
    \\ "sessionId":"5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a"}
;

fn unsignedRequest(buffer: *[request_bytes]u8, method: []const u8, target: []const u8, body: []const u8) []const u8 {
    return std.mem.print(buffer, "{s} {s} HTTP/1.1\r\nHost: t\r\ncontent-length: {d}\r\n\r\n{s}", .{
        method,
        target,
        body.len,
        body,
    }) catch unreachable;
}

fn hexMember(comptime Bytes: type, json: []const u8, name: []const u8) !Bytes {
    var scratch: [1024]u8 = undefined;
    var fixed: std.heap.FixedBufferAllocator = .init(&scratch);
    const value = try std.json.parseFromSliceLeaky(std.json.Value, fixed.allocator(), json, .{});

    const member = value.object.get(name) orelse return error.MissingMember;

    var bytes: Bytes = undefined;
    _ = try std.fmt.hexToBytes(&bytes, member.string);

    return bytes;
}

fn provisionPairing(tmp: *testing.TmpDir, buffer: []u8) !void {
    var contents: [128]u8 = undefined;
    try tmp.dir.writeFile(testing.io, .{
        .sub_path = "code",
        .data = try std.mem.print(&contents, "{{\"code\":\"{s}\",\"createdAt\":{d}}}", .{ pairing_code, wallMs(testIo()) }),
    });

    const path = try std.mem.print(buffer, ".zig-cache/tmp/{s}/code", .{tmp.sub_path});
    try testing.expect(atolla_http_set_pairing_code_path(path.ptr, path.len));
    try hello.set("{\"id\":\"kitchen\"}");
}

fn unprovisionPairing() void {
    pair.setCodePath("/nonexistent/atolla/pairing/code") catch unreachable;
    hello.set("{}") catch unreachable;
}

const test_token = "7c1e5a9b3d8f204617ca0be9352d8f7461a0c3d95e28b7f4016cad3928bf5e7d";

const paired_controller =
    \\[{"controllerId":"p","controllerName":"Phone","pairedAt":1758000000000,"token":
++ "\"" ++ test_token ++ "\"}]";

const signature_line_bytes = credentials.signature_header.len + ": ".len + wire_crypto.signature_max_bytes + "\r\n".len;

const request_bytes = 4 * 1024;

fn signatureLine(
    buffer: *[signature_line_bytes]u8,
    token: wire_crypto.Token,
    boot: wire_crypto.BootId,
    time_ms: u64,
    method: []const u8,
    target: []const u8,
    body: []const u8,
) []const u8 {
    var nonce: wire_crypto.RequestNonce = undefined;
    testIo().random(&nonce);

    var body_hash: wire_crypto.BodyHash = undefined;
    std.crypto.hash.sha2.Sha256.hash(body, &body_hash, .{});

    var header: [wire_crypto.signature_max_bytes]u8 = undefined;
    const signature = wire_crypto.formatSignature(&header, .{
        .body = body_hash,
        .boot = boot,
        .mac = wire_crypto.requestMac(token, method, target, boot, time_ms, nonce, body_hash),
        .nonce = nonce,
        .time_ms = time_ms,
    });

    return std.mem.print(buffer, credentials.signature_header ++ ": {s}\r\n", .{signature}) catch unreachable;
}

fn signedFor(buffer: *[signature_line_bytes]u8, server: *Server, method: []const u8, target: []const u8, body: []const u8) []const u8 {
    return signatureLine(buffer, test_token.*, server.replay_guard.boot, @intCast(nowMs(testIo())), method, target, body);
}

/// Built rather than written out so the declared length cannot drift from the body.
fn signedRequest(buffer: *[request_bytes]u8, server: *Server, method: []const u8, target: []const u8, body: []const u8) []const u8 {
    var line: [signature_line_bytes]u8 = undefined;

    return std.mem.print(buffer, "{s} {s} HTTP/1.1\r\nHost: t\r\n{s}content-length: {d}\r\n\r\n{s}", .{
        method,
        target,
        signedFor(&line, server, method, target, body),
        body.len,
        body,
    }) catch unreachable;
}

const valid_command_body =
    \\{"command":"pause"}
;

const valid_media_server_body =
    \\{"accessToken":"t","baseUrl":"http://x","deviceId":"d","serverId":"s","userId":"u"}
;

const max_test_sealed_plaintext_bytes = 512;

fn sealedFor(buffer: []u8, plaintext: []const u8, ad: []const u8) []const u8 {
    var raw: [max_test_sealed_plaintext_bytes + wire_crypto.seal_overhead]u8 = undefined;
    const sealed = raw[0 .. plaintext.len + wire_crypto.seal_overhead];
    wire_crypto.seal(sealed, plaintext, ad, @splat(7), test_token.*);

    var encoded: [std.base64.standard.Encoder.calcSize(raw.len)]u8 = undefined;

    return std.mem.print(buffer, "{{\"sealed\":\"{s}\"}}", .{
        std.base64.standard.Encoder.encode(&encoded, sealed),
    }) catch unreachable;
}

fn sealedCommandRequest(buffer: *[request_bytes]u8, server: *Server, plaintext: []const u8) []const u8 {
    var body: [sealed_body.bodyBytes(max_test_sealed_plaintext_bytes)]u8 = undefined;

    return signedRequest(buffer, server, "POST", "/command", sealedFor(&body, plaintext, "POST /command"));
}

/// No route will ever match this, so these tests keep asserting 404 as routes are added.
const unrouted = "/no-such-route";

const unrouted_request = "GET " ++ unrouted ++ " HTTP/1.1\r\nHost: t\r\n\r\n";

const hello_get = "GET /hello HTTP/1.1\r\nHost: t\r\n\r\n";

fn get(port: u16) !u16 {
    const connection = try Connection.open(port);
    defer connection.close();

    try connection.send(unrouted_request);

    return connection.status();
}

test "http_server: fuzz any bytes a client sends, and still answer the next request" {
    log.setLevel(.@"error");
    defer log.setLevel(.info);

    var stub: StubHandler = .{ .status = 400, .body = "" };

    var server: Server = undefined;
    try testServer(&server, .{
        .handler = stub.handler(),
        .idle_timeout_ms = 1_000,
        .head_timeout_ms = 1_000,
        .write_timeout_ms = 1_000,
        .max_connections_per_peer = connections_total,
    });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const long_header: [9 * 1024]u8 = @splat('a');

    try testing.fuzz(server.port(), sendsAnyBytes, .{ .corpus = &.{
        fuzz_corpus.seed("GET /hello HTTP/1.1\r\nHost: t\r\n\r\n"),
        fuzz_corpus.seed("POST /pair HTTP/1.1\r\nHost: t\r\nContent-Length: 2\r\n\r\n{}"),
        fuzz_corpus.seed("POST /pair HTTP/1.1\r\nHost: t\r\nExpect: 100-continue\r\nContent-Length: 2\r\n\r\n{}"),
        fuzz_corpus.seed("POST /pair/confirm HTTP/1.1\r\nHost: t\r\nContent-Length: 2\r\n\r\n{}"),
        fuzz_corpus.seed("POST /command HTTP/1.1\r\nHost: t\r\nTransfer-Encoding: chunked\r\n\r\n2\r\n{}\r\n0\r\n\r\n"),
        fuzz_corpus.seed("GET /hello HTTP/1.1\r\nHost: t\r\nX-Long: " ++ long_header ++ "\r\n\r\n"),
        fuzz_corpus.seed("POST /pa5A=ir HTTP/1.1\r\nHost: t\r\nExpect: 100-continue\r\nContent-Length: 2\r\n\r\n\x80"),
        fuzz_corpus.seed("POST /command HTTP/1.1\r\nHos1.1\r\nH\r\nHost: t: t\r\nTmand HTTransfer-Enc"),
    } });
}

fn sendsAnyBytes(port: u16, smith: *testing.Smith) !void {
    var buffer: [16 * 1024]u8 = undefined;
    const bytes = buffer[0..smith.slice(&buffer)];

    const sent = try Connection.open(port);
    sent.send(bytes) catch {};
    sent.closeWithoutTimeWait();

    const check = try Connection.open(port);
    defer check.closeWithoutTimeWait();

    try check.send(unrouted_request);
    try testing.expectEqual(404, try check.status());
}

test "http_server: survives a client that closes part-way through a body it is refused for" {
    var server: Server = undefined;
    try testServer(&server, test_options);
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const truncated = [_][]const u8{
        "POST /pa5A=ir HTTP/1.1\r\nHost: t\r\nExpect: 100-continue\r\nContent-Length: 2\r\n\r\n\x80",
        "POST /hello HTTP/1.1\r\nHost: t\r\nContent-Length: 2\r\n\r\n{",
        "POST /command HTTP/1.1\r\nHost: t\r\natolla-api-version: 99\r\nContent-Length: 2\r\n\r\n{",
    };

    for (truncated) |request| {
        const connection = try Connection.open(server.port());
        try connection.send(request);
        connection.closeWithoutTimeWait();

        try testing.expectEqual(404, try get(server.port()));
    }
}

test "http_server: refuses a head std's parser ended without a blank line" {
    var server: Server = undefined;
    try testServer(&server, test_options);
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    try connection.send("POST /command HTTP/1.1\r\nHos1.1\r\nH\r\nHost: t: t\r\nTmand HTTransfer-Enc");
    connection.closeWithoutTimeWait();

    try testing.expectEqual(404, try get(server.port()));
}

test "http_server: answers nothing more on a connection it has said it will close" {
    var server: Server = undefined;
    try testServer(&server, test_options);
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const hidden = "GET /no-such-route HTTP/1.1\r\nHost: t\r\n\r\n";

    const connection = try Connection.open(server.port());
    defer connection.close();

    try connection.send(std.fmt.comptimePrint("POST /command HTTP/1.1\r\nHost: t\r\nContent-Length: {d}\r\n\r\n", .{hidden.len}));
    try testing.expectEqual(401, try connection.status());

    connection.send(hidden) catch {};

    var rest: [4 * 1024]u8 = undefined;
    const rest_len = connection.reader.interface.readSliceShort(&rest) catch 0;

    try testing.expect(std.mem.find(u8, rest[0..rest_len], "HTTP/1.1 404") == null);
}

test "http_server: serves several requests on one connection" {
    var server: Server = undefined;
    try testServer(&server, test_options);
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    for (0..3) |_| {
        try connection.send(hello_get);
        try testing.expectEqual(200, try connection.status());
    }
}

test "http_server: rejects a head larger than the cap" {
    var server: Server = undefined;
    try testServer(&server, test_options);
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var head: std.ArrayList(u8) = .empty;
    defer head.deinit(testing.allocator);

    const padding: [200]u8 = @splat('p');

    try head.appendSlice(testing.allocator, "GET / HTTP/1.1\r\nHost: t\r\n");
    while (head.items.len <= head_buffer_bytes) {
        try head.appendSlice(testing.allocator, "x-pad: " ++ padding ++ "\r\n");
    }
    try head.appendSlice(testing.allocator, "\r\n");

    try connection.send(head.items);

    try testing.expectEqual(431, try connection.status());
}

test "http_server: rejects a body larger than the cap" {
    var server: Server = undefined;
    try testServer(&server, test_options);
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    try connection.send("POST / HTTP/1.1\r\nHost: t\r\ncontent-length: 1048577\r\n\r\n");

    try testing.expectEqual(413, try connection.status());
}

test "http_server: holds a silent connection for the head timeout, not the keep-alive" {
    var server: Server = undefined;
    try testServer(&server, .{ .head_timeout_ms = 50, .idle_timeout_ms = 10_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    try testing.expectError(error.EndOfStream, connection.status());
}

// A head that arrives in pieces and then stops: the poll before `receiveHead` is satisfied, so the
// deadline has to hold inside the read as well, and the connection slot has to come back.
test "http_server: gives up on a head that stops half way through" {
    var server: Server = undefined;
    try testServer(&server, .{ .max_connections = 1, .head_timeout_ms = 50, .idle_timeout_ms = 50 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const stalled = try Connection.open(server.port());
    defer stalled.close();

    try stalled.send("GET /hel");

    try testing.expectError(error.EndOfStream, stalled.status());
    try testing.expectEqual(404, try get(server.port()));
}

test "http_server: survives a client that vanishes before reading the response" {
    var server: Server = undefined;
    try testServer(&server, test_options);
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    try connection.send(unrouted_request);
    connection.close();

    try testing.expectEqual(404, try get(server.port()));
}

test "http_server: answers 503 once the connection cap is reached" {
    var server: Server = undefined;
    try testServer(&server, .{ .max_connections = 2, .idle_timeout_ms = 1_000, .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    var held: [2]*Connection = undefined;
    for (&held) |*connection| {
        connection.* = try Connection.open(server.port());
        try connection.*.send(hello_get);
        try testing.expectEqual(200, try connection.*.status());
    }
    defer for (held) |connection| connection.close();

    try testing.expectEqual(503, try get(server.port()));
}

test "http_server: refuses a connection beyond its address's share, and takes it once one closes" {
    var server: Server = undefined;
    try testServer(&server, .{
        .max_connections = 4,
        .max_connections_per_peer = 2,
        .idle_timeout_ms = 1_000,
        .head_timeout_ms = 1_000,
    });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const first = try Connection.open(server.port());
    try first.send(hello_get);
    try testing.expectEqual(200, try first.status());

    const second = try Connection.open(server.port());
    defer second.close();
    try second.send(hello_get);
    try testing.expectEqual(200, try second.status());

    try testing.expectEqual(503, try get(server.port()));

    first.close();

    try testing.expectEqual(404, try getOnceServed(server.port()));
}

test "http_server: closes a connection from outside allowedNetworks before reading it" {
    try testing.expect(admission.setAllowedNetworks("[\"10.0.0.0/8\"]"));
    defer _ = admission.setAllowedNetworks("[\"127.0.0.0/8\"]");

    var server: Server = undefined;
    try testServer(&server, test_options);
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    try testing.expectError(error.EndOfStream, connection.status());
    try testing.expectEqual(1, server.refused_outside.len);
}

fn getOnceServed(port: u16) !u16 {
    for (0..20) |_| {
        const status = try get(port);
        if (status != 503) return status;

        testIo().sleep(.fromMilliseconds(50), .awake) catch {};
    }

    return 503;
}

test "http_server: serves the hello body it was given" {
    var server: Server = undefined;
    try testServer(&server, test_options);
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    try hello.set("{\"id\":\"kitchen\"}");

    const connection = try Connection.open(server.port());
    defer connection.close();

    try connection.send("GET /hello HTTP/1.1\r\nHost: t\r\n\r\n");

    try testing.expectEqual(200, try connection.status());
}

test "http_server: answers 405 for a route reached with the wrong method" {
    var server: Server = undefined;
    try testServer(&server, test_options);
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    try connection.send("POST /hello HTTP/1.1\r\nHost: t\r\ncontent-length: 0\r\n\r\n");

    try testing.expectEqual(405, try connection.status());
}

// A panic in a connection thread aborts the process, so every shape reachable from the LAN has
// to be answerable.
test "http_server: survives request shapes that carry no length header" {
    var server: Server = undefined;
    try testServer(&server, test_options);
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const hostile = [_][]const u8{
        "POST /hello HTTP/1.1\r\nHost: t\r\n\r\n",
        "POST /nope HTTP/1.1\r\nHost: t\r\n\r\n",
        "PUT /hello HTTP/1.1\r\nHost: t\r\n\r\n",
        "PATCH /nope HTTP/1.1\r\nHost: t\r\n\r\n",
        "DELETE /hello HTTP/1.1\r\nHost: t\r\n\r\n",
        "POST /hello HTTP/1.1\r\nHost: t\r\nExpect: 100-continue\r\n\r\n",
        "POST /hello HTTP/1.1\r\nHost: t\r\nExpect: something-else\r\n\r\n",
        "HEAD /hello HTTP/1.1\r\nHost: t\r\n\r\n",
        "OPTIONS /hello HTTP/1.1\r\nHost: t\r\n\r\n",
    };

    for (hostile) |raw| {
        const connection = try Connection.open(server.port());
        defer connection.close();

        try connection.send(raw);
        _ = connection.status() catch {};
    }

    try testing.expectEqual(404, try get(server.port()));
}

test "http_server: answers 417 for an expectation it cannot meet" {
    var server: Server = undefined;
    try testServer(&server, test_options);
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    try connection.send("GET /hello HTTP/1.1\r\nHost: t\r\nExpect: nonsense\r\n\r\n");

    try testing.expectEqual(417, try connection.status());
}

test "http_server: answers a body-bearing method that declares no length" {
    var server: Server = undefined;
    try testServer(&server, test_options);
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    try connection.send("POST /hello HTTP/1.1\r\nHost: t\r\n\r\n");

    try testing.expectEqual(405, try connection.status());
}

/// Answers on another thread, like the bridge does, so the wait is not skipped.
const StubHandler = struct {
    status: u16,
    body: []const u8,
    seen: [256]u8 = undefined,
    seen_len: usize = 0,
    driver_seen: [max_driver_record_bytes]u8 = undefined,
    driver_seen_len: usize = 0,

    fn dispatch(
        context: ?*anyopaque,
        request_id: u64,
        route: u32,
        target: [*]const u8,
        target_len: usize,
        body: [*]const u8,
        body_len: usize,
    ) callconv(.c) void {
        _ = target;
        _ = target_len;

        const self: *StubHandler = @ptrCast(@alignCast(context.?));

        // Copied: the slice dies with the request the connection thread is holding.
        if (route == @backingInt(router.Route.driver)) {
            self.driver_seen_len = @min(self.driver_seen.len, body_len);
            @memcpy(self.driver_seen[0..self.driver_seen_len], body[0..self.driver_seen_len]);
        } else {
            self.seen_len = @min(self.seen.len, body_len);
            @memcpy(self.seen[0..self.seen_len], body[0..self.seen_len]);
        }

        const thread = std.Thread.spawn(.{}, answer, .{ self, request_id }) catch return;

        thread.detach();
    }

    fn answer(self: *StubHandler, request_id: u64) void {
        _ = bridge.atolla_http_respond(request_id, self.status, self.body.ptr, self.body.len);
    }

    fn handler(self: *StubHandler) bridge.Handler {
        return .{ .context = self, .dispatch = dispatch };
    }
};

test "http_server: renders a malformed body problem when a handler answers 400" {
    var stub: StubHandler = .{ .status = 400, .body = "" };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var request: [request_bytes]u8 = undefined;
    try connection.send(sealedCommandRequest(&request, &server, valid_command_body));

    try testing.expect(try connection.contains("400 Bad Request"));
    try testing.expect(try connection.contains("\"code\":\"malformed_body\""));
}

test "http_server: renders a problem when a handler answers 501" {
    var stub: StubHandler = .{ .status = 501, .body = "{\"error\":\"notImplemented\"}" };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var request: [request_bytes]u8 = undefined;
    try connection.send(sealedCommandRequest(&request, &server, valid_command_body));

    try testing.expect(try connection.contains("501 Not Implemented"));
    try testing.expect(try connection.contains("content-type: application/problem+json"));
    try testing.expect(try connection.contains("\"code\":\"not_implemented\""));
    try testing.expect(!(try connection.contains("notImplemented")));
}

test "http_server: renders an internal problem when a handler answers another error status" {
    var stub: StubHandler = .{ .status = 500, .body = "{\"error\":\"internalError\"}" };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var request: [request_bytes]u8 = undefined;
    try connection.send(sealedCommandRequest(&request, &server, valid_command_body));

    try testing.expect(try connection.contains("\"code\":\"internal\""));
    try testing.expect(!(try connection.contains("internalError")));
}

test "http_server: hands the handler the body it was sent" {
    var stub: StubHandler = .{ .status = 200, .body = "{}" };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var request: [request_bytes]u8 = undefined;
    try connection.send(sealedCommandRequest(&request, &server, valid_command_body));

    try testing.expectEqual(200, try connection.status());
    try testing.expectEqualStrings(valid_command_body, stub.seen[0..stub.seen_len]);
}

test "http_server: never dispatches a command sent in plain text" {
    var stub: StubHandler = .{ .status = 200, .body = "{}", .seen_len = never_dispatched };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var request: [request_bytes]u8 = undefined;
    try connection.send(signedRequest(&request, &server, "POST", "/command", valid_command_body));

    try testing.expect(try connection.contains("\"code\":\"malformed_body\""));
    try testing.expectEqual(never_dispatched, stub.seen_len);
}

test "http_server: never dispatches a command sealed for another route" {
    var stub: StubHandler = .{ .status = 200, .body = "{}", .seen_len = never_dispatched };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var body: [sealed_body.bodyBytes(max_test_sealed_plaintext_bytes)]u8 = undefined;
    var request: [request_bytes]u8 = undefined;
    try connection.send(signedRequest(&request, &server, "POST", "/command", sealedFor(
        &body,
        valid_command_body,
        "PUT /media-server",
    )));

    try testing.expect(try connection.contains("\"code\":\"malformed_body\""));
    try testing.expectEqual(never_dispatched, stub.seen_len);
}

test "http_server: hands a media server push to the handler that stores it" {
    var stub: StubHandler = .{ .status = 200, .body = "{\"version\":413}" };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var body: [sealed_body.bodyBytes(max_test_sealed_plaintext_bytes)]u8 = undefined;
    var request: [request_bytes]u8 = undefined;
    try connection.send(signedRequest(&request, &server, "PUT", "/media-server", sealedFor(
        &body,
        valid_media_server_body,
        "PUT /media-server",
    )));

    try testing.expectEqual(200, try connection.status());
    try testing.expectEqualStrings(valid_media_server_body, stub.seen[0..stub.seen_len]);
}

test "http_server: never dispatches a media server push sent in plain text" {
    var stub: StubHandler = .{ .status = 200, .body = "{}", .seen_len = never_dispatched };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var request: [request_bytes]u8 = undefined;
    try connection.send(signedRequest(&request, &server, "PUT", "/media-server", valid_media_server_body));

    try testing.expect(try connection.contains("\"code\":\"malformed_body\""));
    try testing.expectEqual(never_dispatched, stub.seen_len);
}

test "http_server: never dispatches a media server push sealed for another route" {
    var stub: StubHandler = .{ .status = 200, .body = "{}", .seen_len = never_dispatched };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var body: [sealed_body.bodyBytes(max_test_sealed_plaintext_bytes)]u8 = undefined;
    var request: [request_bytes]u8 = undefined;
    try connection.send(signedRequest(&request, &server, "PUT", "/media-server", sealedFor(
        &body,
        valid_media_server_body,
        "POST /command",
    )));

    try testing.expect(try connection.contains("\"code\":\"malformed_body\""));
    try testing.expectEqual(never_dispatched, stub.seen_len);
}

test "http_server: never dispatches a media server push it cannot parse" {
    var stub: StubHandler = .{ .status = 200, .body = "{}", .seen_len = never_dispatched };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var body: [sealed_body.bodyBytes(max_test_sealed_plaintext_bytes)]u8 = undefined;
    var request: [request_bytes]u8 = undefined;
    try connection.send(signedRequest(&request, &server, "PUT", "/media-server", sealedFor(
        &body,
        \\{"baseUrl":"http://x","deviceId":"d","serverId":"s","userId":"u"}
    ,
        "PUT /media-server",
    )));

    try testing.expect(try connection.contains("400 Bad Request"));
    try testing.expect(try connection.contains("\"code\":\"malformed_body\""));
    try testing.expectEqual(never_dispatched, stub.seen_len);
}

test "http_server: refuses a media server push carrying no token" {
    var stub: StubHandler = .{ .status = 200, .body = "{}", .seen_len = never_dispatched };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    try connection.send(std.fmt.comptimePrint(
        "PUT /media-server HTTP/1.1\r\nHost: t\r\ncontent-length: {d}\r\n\r\n{s}",
        .{ valid_media_server_body.len, valid_media_server_body },
    ));

    try testing.expectEqual(401, try connection.status());
    try testing.expectEqual(never_dispatched, stub.seen_len);
}

// Over `/state`, since a `/command` body has a shape and an absent one is refused before the
// bridge is reached.
test "http_server: hands the handler an empty body when the request carries none" {
    var stub: StubHandler = .{ .status = 200, .body = "{}", .seen_len = 99 };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var request: [request_bytes]u8 = undefined;
    try connection.send(signedRequest(&request, &server, "GET", "/state", ""));

    try testing.expectEqual(200, try connection.status());
    try testing.expectEqual(0, stub.seen_len);
}

// libcurl sends this for bodies over ~1KB, and Valdi's HTTP stack is libcurl.
test "http_server: hands the handler a body that was announced with an expectation" {
    var stub: StubHandler = .{ .status = 200, .body = "{}" };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var body: [sealed_body.bodyBytes(max_test_sealed_plaintext_bytes)]u8 = undefined;
    const sealed = sealedFor(&body, valid_command_body, "POST /command");
    var line: [signature_line_bytes]u8 = undefined;
    var request: [request_bytes]u8 = undefined;
    try connection.send(try std.mem.print(
        &request,
        "POST /command HTTP/1.1\r\nHost: t\r\n{s}content-length: {d}\r\nExpect: 100-continue\r\n\r\n{s}",
        .{ signedFor(&line, &server, "POST", "/command", sealed), sealed.len, sealed },
    ));

    try testing.expectEqual(100, try connection.status());
    try testing.expectEqual(200, try connection.status());
    try testing.expectEqualStrings(valid_command_body, stub.seen[0..stub.seen_len]);
}

test "http_server: refuses a bridged body larger than it can hold" {
    var stub: StubHandler = .{ .status = 200, .body = "{}" };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var line: [signature_line_bytes]u8 = undefined;
    var request: [request_bytes]u8 = undefined;
    try connection.send(try std.mem.print(
        &request,
        "POST /command HTTP/1.1\r\nHost: t\r\n{s}content-length: {d}\r\n\r\n",
        .{ signedFor(&line, &server, "POST", "/command", ""), sealed_body.bodyBytes(command.max_body_bytes) + 1 },
    ));

    try testing.expectEqual(413, try connection.status());
}

test "http_server: answers 400 for a body that stops short of its length" {
    var stub: StubHandler = .{ .status = 200, .body = "{}" };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var line: [signature_line_bytes]u8 = undefined;
    var request: [request_bytes]u8 = undefined;
    try connection.send(try std.mem.print(
        &request,
        "POST /command HTTP/1.1\r\nHost: t\r\n{s}content-length: 20\r\n\r\nshort",
        .{signedFor(&line, &server, "POST", "/command", "")},
    ));

    try testing.expectEqual(400, try connection.status());
}

/// 99 is a sentinel no body reaches, so a handler still holding it was never dispatched.
const never_dispatched = 99;

test "http_server: refuses a command carrying no credential" {
    var stub: StubHandler = .{ .status = 200, .body = "{}", .seen_len = never_dispatched };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    try connection.send(
        "POST /command HTTP/1.1\r\nHost: t\r\ncontent-length: 19\r\n\r\n" ++ valid_command_body,
    );

    try testing.expect(try connection.contains("401 Unauthorized"));
    try testing.expect(try connection.contains("\"code\":\"invalid_token\""));
}

test "http_server: refuses a command signed by a token it never minted" {
    var stub: StubHandler = .{ .status = 200, .body = "{}", .seen_len = never_dispatched };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    const never_minted: wire_crypto.Token = @splat('0');
    var line: [signature_line_bytes]u8 = undefined;
    const signature = signatureLine(
        &line,
        never_minted,
        server.replay_guard.boot,
        @intCast(nowMs(testIo())),
        "POST",
        "/command",
        valid_command_body,
    );

    var request: [request_bytes]u8 = undefined;
    try connection.send(try std.mem.print(
        &request,
        "POST /command HTTP/1.1\r\nHost: t\r\n{s}content-length: 19\r\n\r\n{s}",
        .{ signature, valid_command_body },
    ));

    try testing.expectEqual(401, try connection.status());
    try testing.expectEqual(never_dispatched, stub.seen_len);
}

test "http_server: refuses a command carrying a bearer token instead of a signature" {
    var stub: StubHandler = .{ .status = 200, .body = "{}", .seen_len = never_dispatched };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    try connection.send("POST /command HTTP/1.1\r\nHost: t\r\nauthorization: Bearer " ++
        test_token ++ "\r\ncontent-length: 19\r\n\r\n" ++ valid_command_body);

    try testing.expectEqual(401, try connection.status());
    try testing.expectEqual(never_dispatched, stub.seen_len);
}

test "http_server: refuses a command carrying two signatures" {
    var stub: StubHandler = .{ .status = 200, .body = "{}", .seen_len = never_dispatched };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var first: [signature_line_bytes]u8 = undefined;
    var second: [signature_line_bytes]u8 = undefined;
    var request: [request_bytes]u8 = undefined;
    try connection.send(try std.mem.print(
        &request,
        "POST /command HTTP/1.1\r\nHost: t\r\n{s}{s}content-length: 19\r\n\r\n{s}",
        .{
            signedFor(&first, &server, "POST", "/command", valid_command_body),
            signedFor(&second, &server, "POST", "/command", valid_command_body),
            valid_command_body,
        },
    ));

    try testing.expectEqual(401, try connection.status());
    try testing.expectEqual(never_dispatched, stub.seen_len);
}

test "http_server: refuses a command whose body is not the one it signed" {
    var stub: StubHandler = .{ .status = 200, .body = "{}", .seen_len = never_dispatched };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    const swapped = "{\"command\":\"play\"}\n";
    var line: [signature_line_bytes]u8 = undefined;
    var request: [request_bytes]u8 = undefined;
    try connection.send(try std.mem.print(
        &request,
        "POST /command HTTP/1.1\r\nHost: t\r\n{s}content-length: 19\r\n\r\n{s}",
        .{ signedFor(&line, &server, "POST", "/command", valid_command_body), swapped },
    ));

    try testing.expect(try connection.contains("\"code\":\"invalid_token\""));
    try testing.expectEqual(never_dispatched, stub.seen_len);
}

test "http_server: refuses a command sent a second time" {
    var stub: StubHandler = .{ .status = 200, .body = "{}" };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    var request: [request_bytes]u8 = undefined;
    const signed = sealedCommandRequest(&request, &server, valid_command_body);

    const first = try Connection.open(server.port());
    defer first.close();
    try first.send(signed);
    try testing.expectEqual(200, try first.status());

    const second = try Connection.open(server.port());
    defer second.close();
    try second.send(signed);

    try testing.expect(try second.contains("401 Unauthorized"));
    try testing.expect(try second.contains("\"code\":\"replayed_request\""));
}

const StaleRefusal = struct {
    boot: []const u8,
    mac: []const u8,
    time: u64,
};

test "http_server: answers a command signed for another boot with a refusal the controller can verify" {
    var stub: StubHandler = .{ .status = 200, .body = "{}", .seen_len = never_dispatched };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    const unknown_boot: wire_crypto.BootId = @splat(0);
    var line: [signature_line_bytes]u8 = undefined;
    const signature = signatureLine(&line, test_token.*, unknown_boot, 0, "POST", "/command", valid_command_body);
    const sent = wire_crypto.parseSignature(signature[credentials.signature_header.len + 2 .. signature.len - 2]).?;

    var request: [request_bytes]u8 = undefined;
    try connection.send(try std.mem.print(
        &request,
        "POST /command HTTP/1.1\r\nHost: t\r\n{s}content-length: 19\r\n\r\n{s}",
        .{ signature, valid_command_body },
    ));

    try testing.expect(try connection.contains("401 Unauthorized"));
    try testing.expect(try connection.contains("\"code\":\"stale_request\""));
    try testing.expectEqual(never_dispatched, stub.seen_len);

    const answer = connection.response[0..connection.response_len];
    const body = answer[std.mem.find(u8, answer, "\r\n\r\n").? + 4 ..];

    var scratch: [1024]u8 = undefined;
    var fixed: std.heap.FixedBufferAllocator = .init(&scratch);
    const refusal = try std.json.parseFromSliceLeaky(StaleRefusal, fixed.allocator(), body, .{
        .ignore_unknown_fields = true,
    });

    var boot: wire_crypto.BootId = undefined;
    _ = try std.fmt.hexToBytes(&boot, refusal.boot);
    var mac: wire_crypto.Mac = undefined;
    _ = try std.fmt.hexToBytes(&mac, refusal.mac);

    try testing.expectEqual(server.replay_guard.boot, boot);
    try testing.expectEqual(wire_crypto.staleRefusalMac(test_token.*, boot, refusal.time, sent.nonce), mac);
}

// The refusal exists to keep hostile traffic off the JS thread, so what it must not do is reach it.
test "http_server: never dispatches a command it refused the credential of" {
    var stub: StubHandler = .{ .status = 200, .body = "{}", .seen_len = never_dispatched };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    try connection.send(
        "POST /command HTTP/1.1\r\nHost: t\r\ncontent-length: 19\r\n\r\n" ++ valid_command_body,
    );

    try testing.expectEqual(401, try connection.status());
    try testing.expectEqual(never_dispatched, stub.seen_len);
}

test "http_server: refuses a command whose shape is not one it serves" {
    var stub: StubHandler = .{ .status = 200, .body = "{}", .seen_len = never_dispatched };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var request: [request_bytes]u8 = undefined;
    try connection.send(sealedCommandRequest(&request, &server, "{\"command\":\"selfDestruct\"}\r\n"));

    try testing.expect(try connection.contains("\"code\":\"malformed_body\""));
    try testing.expectEqual(never_dispatched, stub.seen_len);
}

test "http_server: refuses a state request whose since is not a version" {
    var stub: StubHandler = .{ .status = 200, .body = "{}", .seen_len = never_dispatched };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var request: [request_bytes]u8 = undefined;
    try connection.send(signedRequest(&request, &server, "GET", "/state?since=soon", ""));

    try testing.expect(try connection.contains("\"code\":\"malformed_body\""));
    try testing.expectEqual(never_dispatched, stub.seen_len);
}

test "http_server: refuses a state request carrying no credential" {
    var stub: StubHandler = .{ .status = 200, .body = "{}", .seen_len = never_dispatched };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    try connection.send("GET /state HTTP/1.1\r\nHost: t\r\n\r\n");

    try testing.expectEqual(401, try connection.status());
    try testing.expectEqual(never_dispatched, stub.seen_len);
}

test "http_server: still answers discovery and pairing without a credential" {
    var server: Server = undefined;
    try testServer(&server, test_options);
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const hello_request = try Connection.open(server.port());
    defer hello_request.close();

    try hello_request.send("GET /hello HTTP/1.1\r\nHost: t\r\n\r\n");
    try testing.expectEqual(200, try hello_request.status());

    const pair_request = try Connection.open(server.port());
    defer pair_request.close();

    var request: [request_bytes]u8 = undefined;
    try pair_request.send(unsignedRequest(&request, "POST", "/pair", valid_pair_body));
    try testing.expectEqual(423, try pair_request.status());
}

test "http_server: refuses a version it does not speak, before reading the body" {
    var stub: StubHandler = .{ .status = 200, .body = "{}" };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    try connection.send(
        "POST /pair HTTP/1.1\r\nHost: t\r\nAtolla-API-Version: 9\r\ncontent-length: 19\r\n\r\n" ++ valid_command_body,
    );

    try testing.expectEqual(400, try connection.status());
    try testing.expectEqual(0, stub.seen_len);
}

test "http_server: takes a request that names no version as the current one" {
    var stub: StubHandler = .{ .status = 200, .body = "{}" };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var request: [request_bytes]u8 = undefined;
    try connection.send(sealedCommandRequest(&request, &server, valid_command_body));

    try testing.expectEqual(200, try connection.status());
}

test "http_server: pairs a controller holding the provisioned code" {
    var stub: StubHandler = .{ .status = 200, .body = "{}", .seen_len = never_dispatched };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();
    var path: [std.Io.Dir.max_path_bytes]u8 = undefined;
    try provisionPairing(&tmp, &path);
    defer unprovisionPairing();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const secret = try wire_crypto.randomPairingSecret(testIo());
    const session_id: wire_crypto.SessionId = @splat(0x5a);
    const share = try wire_crypto.pairingShare(secret, pairing_code, &pairing_identities, &session_id);

    var body_buffer: [1024]u8 = undefined;
    var request: [request_bytes]u8 = undefined;

    const started = try Connection.open(server.port());
    defer started.close();

    try started.send(unsignedRequest(&request, "POST", "/pair", try std.mem.print(
        &body_buffer,
        "{{\"controllerId\":\"controller-1\",\"controllerName\":\"Lounge tablet\",\"sessionId\":\"{s}\",\"share\":\"{s}\"}}",
        .{ &std.fmt.bytesToHex(session_id, .lower), &std.fmt.bytesToHex(share, .lower) },
    )));
    const responder_share = try hexMember(wire_crypto.Share, try started.body(), "share");
    const keys = try wire_crypto.initiatorKeys(secret, &session_id, share, responder_share);

    try testing.expectEqual(never_dispatched, stub.seen_len);

    const confirmed = try Connection.open(server.port());
    defer confirmed.close();

    try confirmed.send(unsignedRequest(&request, "POST", "/pair/confirm", try std.mem.print(
        &body_buffer,
        "{{\"confirmation\":\"{s}\",\"sessionId\":\"{s}\"}}",
        .{ &std.fmt.bytesToHex(keys.initiator_confirmation, .lower), &std.fmt.bytesToHex(session_id, .lower) },
    )));
    const confirmation = try hexMember(wire_crypto.Confirmation, try confirmed.body(), "confirmation");

    var record: [256]u8 = undefined;
    try testing.expectEqual(keys.responder_confirmation, confirmation);
    try testing.expectEqualStrings(
        try std.mem.print(
            &record,
            "{{\"controllerId\":\"controller-1\",\"controllerName\":\"Lounge tablet\",\"token\":\"{s}\"}}",
            .{&keys.token},
        ),
        stub.seen[0..stub.seen_len],
    );
}

test "http_server: withholds the confirmation when the record cannot be written" {
    var stub: StubHandler = .{ .status = 500, .body = "" };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();
    var path: [std.Io.Dir.max_path_bytes]u8 = undefined;
    try provisionPairing(&tmp, &path);
    defer unprovisionPairing();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const secret = try wire_crypto.randomPairingSecret(testIo());
    const session_id: wire_crypto.SessionId = @splat(0x5a);
    const share = try wire_crypto.pairingShare(secret, pairing_code, &pairing_identities, &session_id);

    var body_buffer: [1024]u8 = undefined;
    var request: [request_bytes]u8 = undefined;

    const started = try Connection.open(server.port());
    defer started.close();

    try started.send(unsignedRequest(&request, "POST", "/pair", try std.mem.print(
        &body_buffer,
        "{{\"controllerId\":\"controller-1\",\"controllerName\":\"Lounge tablet\",\"sessionId\":\"{s}\",\"share\":\"{s}\"}}",
        .{ &std.fmt.bytesToHex(session_id, .lower), &std.fmt.bytesToHex(share, .lower) },
    )));
    const responder_share = try hexMember(wire_crypto.Share, try started.body(), "share");
    const keys = try wire_crypto.initiatorKeys(secret, &session_id, share, responder_share);

    const confirmed = try Connection.open(server.port());
    defer confirmed.close();

    try confirmed.send(unsignedRequest(&request, "POST", "/pair/confirm", try std.mem.print(
        &body_buffer,
        "{{\"confirmation\":\"{s}\",\"sessionId\":\"{s}\"}}",
        .{ &std.fmt.bytesToHex(keys.initiator_confirmation, .lower), &std.fmt.bytesToHex(session_id, .lower) },
    )));

    try testing.expect(try confirmed.contains("\"internal\""));
    try testing.expect(!try confirmed.contains("\"confirmation\""));
}

const serving_key = "3e9d1f7a5c0b8246e1d3f5a7c9b0e2d4f6a8c1e3b5d7f9a0c2e4b6d8f1a3c5e7";

test "http_server: answers the stream key itself, sealed so only the request that asked can open it" {
    const stream_key_answer = "{\"key\":\"" ++ serving_key ++ "\"}";
    var stub: StubHandler = .{ .status = 204, .body = "", .seen_len = never_dispatched };
    var key: stream_key.StreamKey = .{ .key = serving_key.* };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000, .stream_key = &key });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    var line: [signature_line_bytes]u8 = undefined;
    const signature_line = signedFor(&line, &server, "GET", "/stream-key", "");
    const header_value = signature_line[credentials.signature_header.len + ": ".len .. signature_line.len - "\r\n".len];
    const nonce = wire_crypto.parseSignature(header_value).?.nonce;

    const connection = try Connection.open(server.port());
    defer connection.close();

    var request: [request_bytes]u8 = undefined;
    try connection.send(try std.mem.print(&request, "GET /stream-key HTTP/1.1\r\nHost: t\r\n{s}\r\n", .{signature_line}));

    const body = try connection.body();
    try testing.expect(std.mem.startsWith(u8, body, "{\"sealed\":\""));
    try testing.expect(std.mem.endsWith(u8, body, "\"}"));

    const encoded = body["{\"sealed\":\"".len .. body.len - "\"}".len];
    var sealed_buffer: [256]u8 = undefined;
    const sealed = sealed_buffer[0..try std.base64.standard.Decoder.calcSizeForSlice(encoded)];
    try std.base64.standard.Decoder.decode(sealed, encoded);

    var ad: [64]u8 = undefined;
    var opened: [256]u8 = undefined;
    try testing.expectEqualStrings(stream_key_answer, try wire_crypto.unseal(
        &opened,
        sealed,
        try std.mem.print(&ad, "GET /stream-key {s}", .{&std.fmt.bytesToHex(nonce, .lower)}),
        test_token.*,
    ));

    var other_nonce = nonce;
    other_nonce[0] ^= 1;
    try testing.expectError(error.AuthenticationFailed, wire_crypto.unseal(
        &opened,
        sealed,
        try std.mem.print(&ad, "GET /stream-key {s}", .{&std.fmt.bytesToHex(other_nonce, .lower)}),
        test_token.*,
    ));
    try testing.expectEqual(never_dispatched, stub.seen_len);
}

test "http_server: answers 503 for the stream key while the player isn't streaming" {
    var stub: StubHandler = .{ .status = 204, .body = "" };
    var key: stream_key.StreamKey = .{};

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000, .stream_key = &key });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var request: [request_bytes]u8 = undefined;
    try connection.send(signedRequest(&request, &server, "GET", "/stream-key", ""));

    try testing.expect(try connection.contains("HTTP/1.1 503 "));
    try testing.expect(try connection.contains("\"code\":\"unavailable\""));
}

test "http_server: refuses to confirm a pairing it never started, without crossing" {
    var stub: StubHandler = .{ .status = 200, .body = "{}", .seen_len = never_dispatched };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var request: [request_bytes]u8 = undefined;
    try connection.send(unsignedRequest(&request, "POST", "/pair/confirm", valid_pair_confirm_body));

    try testing.expectEqual(409, try connection.status());
    try testing.expectEqual(never_dispatched, stub.seen_len);
}

test "http_server: an unprovisioned daemon refuses to pair rather than crossing" {
    var stub: StubHandler = .{ .status = 200, .body = "{}" };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    try pair.setCodePath("/nonexistent/atolla/pairing/code");

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    try connection.send(std.fmt.comptimePrint(
        "POST /pair HTTP/1.1\r\nHost: t\r\ncontent-length: {d}\r\n\r\n{s}",
        .{ valid_pair_body.len, valid_pair_body },
    ));

    try testing.expectEqual(423, try connection.status());
    try testing.expectEqual(0, stub.seen_len);
}

test "http_server: answers /hello whatever version was asked for" {
    var server: Server = undefined;
    try testServer(&server, test_options);
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    try hello.set("{}");

    for ([_][]const u8{ "1", "9", "banana" }) |version| {
        const connection = try Connection.open(server.port());
        defer connection.close();

        var request_buffer: [128]u8 = undefined;
        const request = try std.mem.print(
            &request_buffer,
            "GET /hello HTTP/1.1\r\nHost: t\r\nAtolla-API-Version: {s}\r\n\r\n",
            .{version},
        );

        try connection.send(request);
        try testing.expectEqual(200, try connection.status());
    }
}

test "http_server: refuses a pair body it cannot parse, without crossing" {
    var stub: StubHandler = .{ .status = 200, .body = "{}" };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    try connection.send("POST /pair HTTP/1.1\r\nHost: t\r\ncontent-length: 7\r\n\r\nnot me!");

    try testing.expectEqual(400, try connection.status());
    try testing.expectEqual(0, stub.seen_len);
}

test "http_server: refuses a pair body over the route's own cap" {
    var server: Server = undefined;
    try testServer(&server, test_options);
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    try connection.send(std.fmt.comptimePrint(
        "POST /pair HTTP/1.1\r\nHost: t\r\ncontent-length: {d}\r\n\r\n",
        .{pair.max_body_bytes + 1},
    ));

    try testing.expectEqual(413, try connection.status());
}

test "http_server: answers every refusal with a problem, whatever refused it" {
    var server: Server = undefined;
    try testServer(&server, .{ .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    var signed: [request_bytes]u8 = undefined;
    const signed_command = sealedCommandRequest(&signed, &server, valid_command_body);

    const refusals = [_]struct { request: []const u8, code: []const u8 }{
        .{ .request = "GET /no-such-route HTTP/1.1\r\nHost: t\r\n\r\n", .code = "not_found" },
        .{ .request = "GET /pair HTTP/1.1\r\nHost: t\r\n\r\n", .code = "method_not_allowed" },
        .{
            .request = "POST /pair HTTP/1.1\r\nHost: t\r\ntransfer-encoding: chunked\r\n\r\n",
            .code = "length_required",
        },
        .{
            .request = "POST /pair HTTP/1.1\r\nHost: t\r\nAtolla-API-Version: 9\r\ncontent-length: 19\r\n\r\n" ++ valid_command_body,
            .code = "unsupported_api_version",
        },
        .{
            .request = "POST /pair HTTP/1.1\r\nHost: t\r\ncontent-length: 7\r\n\r\nnope!!!",
            .code = "malformed_body",
        },
        // Nothing is attached to answer a routed request in this server.
        .{
            .request = signed_command,
            .code = "unavailable",
        },
        .{ .request = "GET /hello HTTP/1.1\r\nHost: t\r\nExpect: nonsense\r\n\r\n", .code = "expectation_failed" },
    };

    for (refusals) |refusal| {
        const connection = try Connection.open(server.port());
        defer connection.close();

        try connection.send(refusal.request);

        try testing.expect(try connection.contains("content-type: application/problem+json"));
        try testing.expect(try connection.contains(refusal.code));
    }
}

test "http_server: answers 504 when the handler never does" {
    const silent = struct {
        fn dispatch(_: ?*anyopaque, _: u64, _: u32, _: [*]const u8, _: usize, _: [*]const u8, _: usize) callconv(.c) void {}
    };

    var server: Server = undefined;
    try testServer(&server, .{
        .handler = .{ .dispatch = silent.dispatch },
        .handler_timeout_ms = 50,
        .head_timeout_ms = 1_000,
    });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var request: [request_bytes]u8 = undefined;
    try connection.send(sealedCommandRequest(&request, &server, valid_command_body));

    try testing.expectEqual(504, try connection.status());
}

test "http_server: answers 503 when nothing is attached to answer" {
    var server: Server = undefined;
    try testServer(&server, test_options);
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var request: [request_bytes]u8 = undefined;
    try connection.send(sealedCommandRequest(&request, &server, valid_command_body));

    try testing.expectEqual(503, try connection.status());
}

test "http_server: answers /hello without reaching the handler" {
    const refuses = struct {
        fn dispatch(_: ?*anyopaque, _: u64, _: u32, _: [*]const u8, _: usize, _: [*]const u8, _: usize) callconv(.c) void {
            unreachable;
        }
    };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = .{ .dispatch = refuses.dispatch }, .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    try hello.set("{}");

    const connection = try Connection.open(server.port());
    defer connection.close();

    try connection.send("GET /hello HTTP/1.1\r\nHost: t\r\n\r\n");

    try testing.expectEqual(200, try connection.status());
}

test "http_server: serves and shuts down through the C ABI" {
    const host = "127.0.0.1";
    const hosted = atolla_http_start(host, host.len, 0, null, null) orelse return error.StartFailed;

    try testing.expectEqual(404, try get(atolla_http_port(hosted)));

    atolla_http_stop(hosted);
}

test "http_server: a second server can be hosted after the first is stopped" {
    const host = "127.0.0.1";

    const first = atolla_http_start(host, host.len, 0, null, null) orelse return error.StartFailed;
    const port = atolla_http_port(first);
    atolla_http_stop(first);

    const second = atolla_http_start(host, host.len, 0, null, null) orelse return error.StartFailed;
    defer atolla_http_stop(second);

    try testing.expect(atolla_http_port(second) != 0);
    try testing.expectEqual(404, try get(atolla_http_port(second)));
    try testing.expect(port != 0);
}

test "http_server: a refusal before the body answers with its own status, not 100 Continue" {
    var server: Server = undefined;
    try testServer(&server, test_options);
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var line: [signature_line_bytes]u8 = undefined;
    var request: [request_bytes]u8 = undefined;
    try connection.send(try std.mem.print(
        &request,
        "POST /command HTTP/1.1\r\nHost: t\r\n{s}content-length: {d}\r\nExpect: 100-continue\r\n\r\n",
        .{ signedFor(&line, &server, "POST", "/command", ""), sealed_body.bodyBytes(command.max_body_bytes) + 1 },
    ));

    try testing.expectEqual(413, try connection.status());
}

const MediaCache = struct {
    store: media_store.Store,
    tmp: testing.TmpDir,

    fn open(self: *MediaCache, capacity: u64, window: []const []const u8) !void {
        self.tmp = testing.tmpDir(.{ .iterate = true });

        var buffer: [std.Io.Dir.max_path_bytes]u8 = undefined;
        const path = try std.mem.print(&buffer, ".zig-cache/tmp/{s}", .{self.tmp.sub_path});

        self.store = try .open(testIo(), path, capacity);

        var held: [media_store.max_window_tracks][]const u8 = undefined;
        _ = try self.store.setWindow(window, &held);
    }

    fn close(self: *MediaCache) void {
        self.store.close();
        self.tmp.cleanup();
    }

    fn isEmpty(self: *MediaCache) !bool {
        var entries = self.tmp.dir.iterate();

        return try entries.next(testing.io) == null;
    }
};

fn sendUpload(port: u16, request: []const u8) !u16 {
    const connection = try Connection.open(port);
    defer connection.close();

    try connection.send(request);

    return connection.status();
}

fn sendSignedUpload(server: *Server, id: []const u8, body: []const u8) !u16 {
    var target: [256]u8 = undefined;
    var request: [request_bytes]u8 = undefined;

    return sendUpload(
        server.port(),
        signedRequest(&request, server, "PUT", try std.mem.print(&target, "/media/{s}", .{id}), body),
    );
}

test "http_server: stores an upload under its track id, answering 201 and then 204 when it is replaced" {
    var cache: MediaCache = undefined;
    try cache.open(100, &.{"track-1"});
    defer cache.close();

    var server: Server = undefined;
    try testServer(&server, .{ .head_timeout_ms = 1_000, .media = &cache.store });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    try testing.expectEqual(201, try sendSignedUpload(&server, "track-1", "first"));
    try testing.expectEqual(204, try sendSignedUpload(&server, "track-1", "second"));

    var buffer: [16]u8 = undefined;
    try testing.expectEqualStrings("second", try cache.tmp.dir.readFile(testing.io, "track-1", &buffer));
}

test "http_server: an upload whose body is not the one it signed leaves no file and no reservation" {
    var cache: MediaCache = undefined;
    try cache.open(5, &.{"track-1"});
    defer cache.close();

    var server: Server = undefined;
    try testServer(&server, .{ .head_timeout_ms = 1_000, .media = &cache.store });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    var line: [signature_line_bytes]u8 = undefined;
    var request: [request_bytes]u8 = undefined;
    const swapped = try std.mem.print(
        &request,
        "PUT /media/track-1 HTTP/1.1\r\nHost: t\r\n{s}content-length: 5\r\n\r\nfakes",
        .{signedFor(&line, &server, "PUT", "/media/track-1", "first")},
    );

    try testing.expectEqual(401, try sendUpload(server.port(), swapped));
    try testing.expect(try cache.isEmpty());

    try testing.expectEqual(201, try sendSignedUpload(&server, "track-1", "first"));
}

test "http_server: refuses an upload larger than the whole cache before inviting the body" {
    var cache: MediaCache = undefined;
    try cache.open(4, &.{"track-1"});
    defer cache.close();

    var server: Server = undefined;
    try testServer(&server, .{ .head_timeout_ms = 1_000, .media = &cache.store });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var line: [signature_line_bytes]u8 = undefined;
    var request: [request_bytes]u8 = undefined;
    try connection.send(try std.mem.print(
        &request,
        "PUT /media/track-1 HTTP/1.1\r\nHost: t\r\n{s}content-length: 5\r\nExpect: 100-continue\r\n\r\n",
        .{signedFor(&line, &server, "PUT", "/media/track-1", "")},
    ));

    try testing.expectEqual(413, try connection.status());
    try testing.expect(try cache.isEmpty());
}

test "http_server: answers 404 for an upload whose track id isn't letters, digits, dashes and underscores" {
    var cache: MediaCache = undefined;
    try cache.open(100, &.{"track-1"});
    defer cache.close();

    var server: Server = undefined;
    try testServer(&server, .{ .head_timeout_ms = 1_000, .media = &cache.store });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    try testing.expectEqual(404, try sendSignedUpload(&server, "..%2Fpairing", "x"));
    try testing.expectEqual(404, try sendSignedUpload(&server, ".hidden", "x"));
    try testing.expect(try cache.isEmpty());
}

test "http_server: refuses an upload carrying no token" {
    var cache: MediaCache = undefined;
    try cache.open(100, &.{"track-1"});
    defer cache.close();

    var server: Server = undefined;
    try testServer(&server, .{ .head_timeout_ms = 1_000, .media = &cache.store });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    try testing.expectEqual(401, try sendUpload(server.port(), "PUT /media/track-1 HTTP/1.1\r\nHost: t\r\ncontent-length: 1\r\n\r\nx"));
    try testing.expect(try cache.isEmpty());
}

test "http_server: refuses an empty upload" {
    var cache: MediaCache = undefined;
    try cache.open(100, &.{"track-1"});
    defer cache.close();

    var server: Server = undefined;
    try testServer(&server, .{ .head_timeout_ms = 1_000, .media = &cache.store });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    try testing.expectEqual(400, try sendSignedUpload(&server, "track-1", ""));
    try testing.expect(try cache.isEmpty());
}

test "http_server: an upload that stops short leaves no file behind" {
    var cache: MediaCache = undefined;
    try cache.open(100, &.{"track-1"});
    defer cache.close();

    var server: Server = undefined;
    try testServer(&server, .{ .head_timeout_ms = 1_000, .idle_timeout_ms = 50, .media = &cache.store });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    var line: [signature_line_bytes]u8 = undefined;
    var request: [request_bytes]u8 = undefined;
    const short = try std.mem.print(
        &request,
        "PUT /media/track-1 HTTP/1.1\r\nHost: t\r\n{s}content-length: 10\r\n\r\nshort",
        .{signedFor(&line, &server, "PUT", "/media/track-1", "")},
    );

    try testing.expectEqual(400, try sendUpload(server.port(), short));
    try testing.expect(try cache.isEmpty());
}

test "http_server: an upload is not held to the 1 MiB cap the other routes share" {
    var cache: MediaCache = undefined;
    try cache.open(2 * 1024 * 1024, &.{"track-1"});
    defer cache.close();

    var server: Server = undefined;
    try testServer(&server, .{ .head_timeout_ms = 1_000, .media = &cache.store });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const length = 1024 * 1024 + 1;
    const body = try testing.allocator.alloc(u8, length);
    defer testing.allocator.free(body);
    @memset(body, 'a');

    const connection = try Connection.open(server.port());
    defer connection.close();

    var line: [signature_line_bytes]u8 = undefined;
    var request: [request_bytes]u8 = undefined;
    try connection.send(try std.mem.print(
        &request,
        "PUT /media/track-1 HTTP/1.1\r\nHost: t\r\n{s}content-length: {d}\r\n\r\n",
        .{ signedFor(&line, &server, "PUT", "/media/track-1", body), length },
    ));
    try connection.send(body);

    try testing.expectEqual(201, try connection.status());

    const stat = try cache.tmp.dir.statFile(testing.io, "track-1", .{});
    try testing.expectEqual(length, stat.size);
}

test "http_server: answers 503 for an upload when no cache was set up" {
    var server: Server = undefined;
    try testServer(&server, .{ .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    try testing.expectEqual(503, try sendSignedUpload(&server, "track-1", "x"));
}

test "http_server: refuses an upload of a track the cache window doesn't list before inviting the body" {
    var cache: MediaCache = undefined;
    try cache.open(100, &.{"track-1"});
    defer cache.close();

    var server: Server = undefined;
    try testServer(&server, .{ .head_timeout_ms = 1_000, .media = &cache.store });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var line: [signature_line_bytes]u8 = undefined;
    var request: [request_bytes]u8 = undefined;
    try connection.send(try std.mem.print(
        &request,
        "PUT /media/track-2 HTTP/1.1\r\nHost: t\r\n{s}content-length: 5\r\nExpect: 100-continue\r\n\r\n",
        .{signedFor(&line, &server, "PUT", "/media/track-2", "")},
    ));

    try testing.expectEqual(409, try connection.status());
    try testing.expect(try cache.isEmpty());
}

test "http_server: answers 507 for an upload the cache window ranks behind tracks that already fill the cache" {
    var cache: MediaCache = undefined;
    try cache.open(4, &.{ "track-1", "track-2" });
    defer cache.close();

    var server: Server = undefined;
    try testServer(&server, .{ .head_timeout_ms = 1_000, .media = &cache.store });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    try testing.expectEqual(201, try sendSignedUpload(&server, "track-1", "abcd"));
    try testing.expectEqual(507, try sendSignedUpload(&server, "track-2", "x"));
}

test "http_server: a cache window deletes the tracks it doesn't list and answers which of its own are held" {
    var cache: MediaCache = undefined;
    try cache.open(100, &.{});
    defer cache.close();

    try cache.tmp.dir.writeFile(testing.io, .{ .sub_path = "track-1", .data = "x" });
    try cache.tmp.dir.writeFile(testing.io, .{ .sub_path = "track-2", .data = "x" });

    var server: Server = undefined;
    try testServer(&server, .{ .head_timeout_ms = 1_000, .media = &cache.store });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var request: [request_bytes]u8 = undefined;
    try connection.send(signedRequest(&request, &server, "PUT", "/media",
        \\{"trackIds":["track-3","track-1"]}
    ));

    try testing.expect(try connection.contains("HTTP/1.1 200 "));
    try testing.expect(try connection.contains(
        \\{"held":["track-1"]}
    ));
    try testing.expectError(error.FileNotFound, cache.tmp.dir.statFile(testing.io, "track-2", .{}));
}

test "http_server: hands a cache window to the handler, and still answers which tracks are held itself" {
    var stub: StubHandler = .{ .status = 204, .body = "" };

    var cache: MediaCache = undefined;
    try cache.open(100, &.{});
    defer cache.close();

    try cache.tmp.dir.writeFile(testing.io, .{ .sub_path = "track-1", .data = "x" });

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000, .media = &cache.store });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    const body =
        \\{"trackIds":["track-1"]}
    ;
    var request: [request_bytes]u8 = undefined;
    try connection.send(signedRequest(&request, &server, "PUT", "/media", body));

    try testing.expect(try connection.contains("HTTP/1.1 200 "));
    try testing.expect(try connection.contains(
        \\{"held":["track-1"]}
    ));
    try testing.expectEqualStrings(body, stub.seen[0..stub.seen_len]);
}

test "http_server: refuses a cache window it can't parse" {
    var cache: MediaCache = undefined;
    try cache.open(100, &.{});
    defer cache.close();

    var server: Server = undefined;
    try testServer(&server, .{ .head_timeout_ms = 1_000, .media = &cache.store });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var request: [request_bytes]u8 = undefined;
    try connection.send(signedRequest(&request, &server, "PUT", "/media",
        \\{"trackIds":["../pairing"]}
    ));

    try testing.expectEqual(400, try connection.status());
}

test "http_server: answers 503 for a cache window when no cache was set up" {
    var server: Server = undefined;
    try testServer(&server, .{ .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var request: [request_bytes]u8 = undefined;
    try connection.send(signedRequest(&request, &server, "PUT", "/media",
        \\{"trackIds":[]}
    ));

    try testing.expectEqual(503, try connection.status());
}

const lounge_tablet = credentials.Controller.init("tablet-1", "Lounge tablet").?;

test "http_server: refuses a command from a controller that isn't driving the player, naming the one that is" {
    var stub: StubHandler = .{ .status = 202, .body = "{}", .seen_len = never_dispatched };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    server.driver.takeOver(testIo(), &lounge_tablet).release(testIo());

    const connection = try Connection.open(server.port());
    defer connection.close();

    var request: [request_bytes]u8 = undefined;
    try connection.send(sealedCommandRequest(&request, &server, valid_command_body));

    try testing.expect(try connection.contains("HTTP/1.1 409 "));
    try testing.expect(try connection.contains("\"controllerName\":\"Lounge tablet\""));
    try testing.expectEqual(never_dispatched, stub.seen_len);
}

const phone_driver_record =
    \\{"controllerId":"p","controllerName":"Phone"}
;

test "http_server: makes the first controller to send a command the driver, and tells the handler" {
    var stub: StubHandler = .{ .status = 202, .body = "{}", .seen_len = never_dispatched };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var request: [request_bytes]u8 = undefined;
    try connection.send(sealedCommandRequest(&request, &server, valid_command_body));

    try testing.expectEqual(202, try connection.status());
    try testing.expectEqualStrings(phone_driver_record, stub.driver_seen[0..stub.driver_seen_len]);
    try testing.expectEqualStrings(valid_command_body, stub.seen[0..stub.seen_len]);
    try testing.expect(server.driver.check(testIo(), &lounge_tablet) == .in_use);
}

test "http_server: hands the player to a controller that takes it over, and tells the handler" {
    var stub: StubHandler = .{ .status = 204, .body = "", .seen_len = never_dispatched };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    server.driver.takeOver(testIo(), &lounge_tablet).release(testIo());

    const connection = try Connection.open(server.port());
    defer connection.close();

    var request: [request_bytes]u8 = undefined;
    try connection.send(signedRequest(&request, &server, "PUT", "/driver", ""));

    try testing.expectEqual(204, try connection.status());
    try testing.expectEqualStrings(phone_driver_record, stub.driver_seen[0..stub.driver_seen_len]);
    try testing.expectEqual(never_dispatched, stub.seen_len);
    try testing.expect(server.driver.check(testIo(), &lounge_tablet) == .in_use);
}

test "http_server: gives the player a new stream key when it's taken over" {
    var stub: StubHandler = .{ .status = 204, .body = "" };
    var key: stream_key.StreamKey = .{ .key = serving_key.* };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000, .stream_key = &key });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    const connection = try Connection.open(server.port());
    defer connection.close();

    var request: [request_bytes]u8 = undefined;
    try connection.send(signedRequest(&request, &server, "PUT", "/driver", ""));

    try testing.expectEqual(204, try connection.status());
    try testing.expect(!std.mem.eql(u8, serving_key, &key.get(testIo()).?));
}

test "http_server: refuses the stream key to a controller that isn't driving the player" {
    var stub: StubHandler = .{ .status = 200, .body = "{}", .seen_len = never_dispatched };

    var server: Server = undefined;
    try testServer(&server, .{ .handler = stub.handler(), .head_timeout_ms = 1_000 });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    server.driver.takeOver(testIo(), &lounge_tablet).release(testIo());

    const connection = try Connection.open(server.port());
    defer connection.close();

    var request: [request_bytes]u8 = undefined;
    try connection.send(signedRequest(&request, &server, "GET", "/stream-key", ""));

    try testing.expect(try connection.contains("\"code\":\"player_taken\""));
    try testing.expectEqual(never_dispatched, stub.seen_len);
}

test "http_server: refuses a cache window from a controller that isn't driving the player" {
    var cache: MediaCache = undefined;
    try cache.open(100, &.{});
    defer cache.close();

    try cache.tmp.dir.writeFile(testing.io, .{ .sub_path = "track-1", .data = "x" });

    var server: Server = undefined;
    try testServer(&server, .{ .head_timeout_ms = 1_000, .media = &cache.store });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    server.driver.takeOver(testIo(), &lounge_tablet).release(testIo());

    const connection = try Connection.open(server.port());
    defer connection.close();

    var request: [request_bytes]u8 = undefined;
    try connection.send(signedRequest(&request, &server, "PUT", "/media",
        \\{"trackIds":[]}
    ));

    try testing.expect(try connection.contains("\"code\":\"player_taken\""));
    _ = try cache.tmp.dir.statFile(testing.io, "track-1", .{});
}

test "http_server: refuses an upload from a controller that isn't driving the player before inviting the body" {
    var cache: MediaCache = undefined;
    try cache.open(100, &.{"track-1"});
    defer cache.close();

    var server: Server = undefined;
    try testServer(&server, .{ .head_timeout_ms = 1_000, .media = &cache.store });
    defer server.deinit();

    var harness = try Harness.start(&server);
    defer harness.stop();

    server.driver.takeOver(testIo(), &lounge_tablet).release(testIo());

    const connection = try Connection.open(server.port());
    defer connection.close();

    var line: [signature_line_bytes]u8 = undefined;
    var request: [request_bytes]u8 = undefined;
    try connection.send(try std.mem.print(
        &request,
        "PUT /media/track-1 HTTP/1.1\r\nHost: t\r\n{s}content-length: 5\r\nExpect: 100-continue\r\n\r\n",
        .{signedFor(&line, &server, "PUT", "/media/track-1", "")},
    ));

    try testing.expect(try connection.contains("\"code\":\"player_taken\""));
    try testing.expect(try cache.isEmpty());
}

test "http_server: refuses a host it cannot parse rather than binding something else" {
    const host = "not-an-address";

    try testing.expectEqual(null, atolla_http_start(host, host.len, 0, null, null));
}

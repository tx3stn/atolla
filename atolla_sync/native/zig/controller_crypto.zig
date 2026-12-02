const std = @import("std");
const wire_crypto = @import("wire_crypto");

export fn atolla_controller_finish_pairing(
    secret_hex: [*]const u8,
    secret_hex_len: usize,
    session_id_hex: [*]const u8,
    session_id_hex_len: usize,
    initiator_share_hex: [*]const u8,
    initiator_share_hex_len: usize,
    responder_share_hex: [*]const u8,
    responder_share_hex_len: usize,
    initiator_confirmation_hex_out: *[2 * @sizeOf(wire_crypto.Confirmation)]u8,
    responder_confirmation_hex_out: *[2 * @sizeOf(wire_crypto.Confirmation)]u8,
    token_out: *wire_crypto.Token,
) bool {
    const secret = decodeHex(wire_crypto.PairingSecret, secret_hex[0..secret_hex_len]) orelse return false;
    const session_id = decodeHex(wire_crypto.SessionId, session_id_hex[0..session_id_hex_len]) orelse return false;
    const initiator_share = decodeHex(wire_crypto.Share, initiator_share_hex[0..initiator_share_hex_len]) orelse
        return false;
    const responder_share = decodeHex(wire_crypto.Share, responder_share_hex[0..responder_share_hex_len]) orelse
        return false;

    const keys = wire_crypto.initiatorKeys(secret, &session_id, initiator_share, responder_share) catch return false;

    initiator_confirmation_hex_out.* = std.fmt.bytesToHex(keys.initiator_confirmation, .lower);
    responder_confirmation_hex_out.* = std.fmt.bytesToHex(keys.responder_confirmation, .lower);
    token_out.* = keys.token;

    return true;
}

export fn atolla_controller_seal(
    token: [*]const u8,
    token_len: usize,
    ad: [*]const u8,
    ad_len: usize,
    plaintext: [*]const u8,
    plaintext_len: usize,
    sealed_out: [*]u8,
    sealed_len: usize,
) bool {
    const token_value = tokenFrom(token[0..token_len]) orelse return false;
    if (sealed_len != atolla_controller_sealed_length(plaintext_len)) return false;

    var threaded: std.Io.Threaded = .init_single_threaded;
    var nonce: wire_crypto.SealNonce = undefined;
    threaded.io().randomSecure(&nonce) catch return false;

    const raw = std.heap.page_allocator.alloc(u8, plaintext_len + wire_crypto.seal_overhead) catch return false;
    defer std.heap.page_allocator.free(raw);

    wire_crypto.seal(raw, plaintext[0..plaintext_len], ad[0..ad_len], nonce, token_value);
    _ = std.base64.standard.Encoder.encode(sealed_out[0..sealed_len], raw);

    return true;
}

export fn atolla_controller_sealed_length(plaintext_len: usize) usize {
    return std.base64.standard.Encoder.calcSize(plaintext_len + wire_crypto.seal_overhead);
}

export fn atolla_controller_sign_request(
    token: [*]const u8,
    token_len: usize,
    method: [*]const u8,
    method_len: usize,
    target: [*]const u8,
    target_len: usize,
    body: [*]const u8,
    body_len: usize,
    boot_hex: [*]const u8,
    boot_hex_len: usize,
    time_ms: u64,
    header_out: [*]u8,
    header_capacity: usize,
    header_len_out: *usize,
    nonce_hex_out: *[2 * @sizeOf(wire_crypto.RequestNonce)]u8,
) bool {
    const token_value = tokenFrom(token[0..token_len]) orelse return false;
    const boot = decodeHex(wire_crypto.BootId, boot_hex[0..boot_hex_len]) orelse return false;
    const target_text = target[0..target_len];

    if (!isRouteTarget(target_text)) return false;
    if (header_capacity < wire_crypto.signature_max_bytes) return false;

    var threaded: std.Io.Threaded = .init_single_threaded;
    var nonce: wire_crypto.RequestNonce = undefined;
    threaded.io().randomSecure(&nonce) catch return false;

    var body_hash: wire_crypto.BodyHash = undefined;
    std.crypto.hash.sha2.Sha256.hash(body[0..body_len], &body_hash, .{});

    const mac = wire_crypto.requestMac(token_value, method[0..method_len], target_text, boot, time_ms, nonce, body_hash);
    const header = wire_crypto.formatSignature(header_out[0..wire_crypto.signature_max_bytes], .{
        .body = body_hash,
        .boot = boot,
        .mac = mac,
        .nonce = nonce,
        .time_ms = time_ms,
    });

    header_len_out.* = header.len;
    nonce_hex_out.* = std.fmt.bytesToHex(nonce, .lower);

    return true;
}

export fn atolla_controller_start_pairing(
    code: [*]const u8,
    code_len: usize,
    controller_id: [*]const u8,
    controller_id_len: usize,
    controller_name: [*]const u8,
    controller_name_len: usize,
    player_id: [*]const u8,
    player_id_len: usize,
    secret_hex_out: *[2 * @sizeOf(wire_crypto.PairingSecret)]u8,
    session_id_hex_out: *[2 * @sizeOf(wire_crypto.SessionId)]u8,
    share_hex_out: *[2 * @sizeOf(wire_crypto.Share)]u8,
) bool {
    var threaded: std.Io.Threaded = .init_single_threaded;
    const io = threaded.io();

    const secret = wire_crypto.randomPairingSecret(io) catch return false;

    var session_id: wire_crypto.SessionId = undefined;
    io.randomSecure(&session_id) catch return false;

    const identities = [_][]const u8{
        controller_id[0..controller_id_len],
        controller_name[0..controller_name_len],
        player_id[0..player_id_len],
    };
    const share = wire_crypto.pairingShare(secret, code[0..code_len], &identities, &session_id) catch return false;

    secret_hex_out.* = std.fmt.bytesToHex(secret, .lower);
    session_id_hex_out.* = std.fmt.bytesToHex(session_id, .lower);
    share_hex_out.* = std.fmt.bytesToHex(share, .lower);

    return true;
}

export fn atolla_controller_unseal(
    token: [*]const u8,
    token_len: usize,
    ad: [*]const u8,
    ad_len: usize,
    sealed: [*]const u8,
    sealed_len: usize,
    plaintext_out: [*]u8,
    plaintext_capacity: usize,
    plaintext_len_out: *usize,
) bool {
    const token_value = tokenFrom(token[0..token_len]) orelse return false;
    const sealed_text = sealed[0..sealed_len];

    const raw_len = std.base64.standard.Decoder.calcSizeForSlice(sealed_text) catch return false;
    const raw = std.heap.page_allocator.alloc(u8, raw_len) catch return false;
    defer std.heap.page_allocator.free(raw);

    std.base64.standard.Decoder.decode(raw, sealed_text) catch return false;

    const unsealed = wire_crypto.unseal(plaintext_out[0..plaintext_capacity], raw, ad[0..ad_len], token_value) catch
        return false;
    plaintext_len_out.* = unsealed.len;

    return true;
}

export fn atolla_controller_unsealed_capacity(sealed_len: usize) usize {
    const raw_len = std.base64.standard.Decoder.calcSizeUpperBound(sealed_len) catch return 0;

    return raw_len -| wire_crypto.seal_overhead;
}

export fn atolla_controller_verify_stale_refusal(
    token: [*]const u8,
    token_len: usize,
    boot_hex: [*]const u8,
    boot_hex_len: usize,
    time_ms: u64,
    nonce_hex: [*]const u8,
    nonce_hex_len: usize,
    mac_hex: [*]const u8,
    mac_hex_len: usize,
) bool {
    const token_value = tokenFrom(token[0..token_len]) orelse return false;
    const boot = decodeHex(wire_crypto.BootId, boot_hex[0..boot_hex_len]) orelse return false;
    const nonce = decodeHex(wire_crypto.RequestNonce, nonce_hex[0..nonce_hex_len]) orelse return false;
    const mac = decodeHex(wire_crypto.Mac, mac_hex[0..mac_hex_len]) orelse return false;

    const expected = wire_crypto.staleRefusalMac(token_value, boot, time_ms, nonce);

    return std.crypto.timing_safe.eql(wire_crypto.Mac, expected, mac);
}

fn decodeHex(comptime Bytes: type, text: []const u8) ?Bytes {
    var bytes: Bytes = undefined;
    if (text.len != 2 * bytes.len) return null;

    _ = std.fmt.hexToBytes(&bytes, text) catch return null;

    return bytes;
}

fn isRouteTarget(target: []const u8) bool {
    if (target.len == 0) return false;

    for (target) |byte| {
        if (!std.ascii.isAlphanumeric(byte) and std.mem.indexOfScalar(u8, "/?=-_", byte) == null) return false;
    }

    return true;
}

fn tokenFrom(text: []const u8) ?wire_crypto.Token {
    if (text.len != @sizeOf(wire_crypto.Token)) return null;

    return text[0..@sizeOf(wire_crypto.Token)].*;
}

const testing = std.testing;

const example = struct {
    const boot_hex = "00112233445566778899aabbccddeeff";
    const controller_id = "atolla-0123456789abcdef";
    const controller_name = "kitchen phone";
    const media_server_ad = "PUT /media-server";
    const player_id = "fedcba9876543210";
    const stale_mac_hex = "f7e19439d5a44ab29eeadc8c696ef1bf41703ff8f2710730f9bfc9a0a1c70e14";
    const stale_nonce_hex = "0f0e0d0c0b0a09080706050403020100";
    const token = "7c1e5a9b3d8f204617ca0be9352d8f7461a0c3d95e28b7f4016cad3928bf5e7d";
};

const Signed = struct {
    header: [wire_crypto.signature_max_bytes]u8,
    header_len: usize,
    nonce_hex: [2 * @sizeOf(wire_crypto.RequestNonce)]u8,

    fn text(self: *const Signed) []const u8 {
        return self.header[0..self.header_len];
    }
};

fn sign(token: []const u8, target: []const u8, body: []const u8, boot_hex: []const u8) ?Signed {
    var signed: Signed = undefined;

    const signed_ok = atolla_controller_sign_request(
        token.ptr,
        token.len,
        "PUT",
        3,
        target.ptr,
        target.len,
        body.ptr,
        body.len,
        boot_hex.ptr,
        boot_hex.len,
        1234567,
        &signed.header,
        signed.header.len,
        &signed.header_len,
        &signed.nonce_hex,
    );

    return if (signed_ok) signed else null;
}

fn seal(plaintext: []const u8, sealed: []u8) bool {
    return atolla_controller_seal(
        example.token,
        example.token.len,
        example.media_server_ad,
        example.media_server_ad.len,
        plaintext.ptr,
        plaintext.len,
        sealed.ptr,
        sealed.len,
    );
}

fn unseal(sealed: []const u8, ad: []const u8, plaintext: []u8) ?[]const u8 {
    var length: usize = 0;

    const unsealed = atolla_controller_unseal(
        example.token,
        example.token.len,
        ad.ptr,
        ad.len,
        sealed.ptr,
        sealed.len,
        plaintext.ptr,
        plaintext.len,
        &length,
    );

    return if (unsealed) plaintext[0..length] else null;
}

fn verifyStale(mac_hex: []const u8) bool {
    return atolla_controller_verify_stale_refusal(
        example.token,
        example.token.len,
        example.boot_hex,
        example.boot_hex.len,
        1234567,
        example.stale_nonce_hex,
        example.stale_nonce_hex.len,
        mac_hex.ptr,
        mac_hex.len,
    );
}

const Started = struct {
    secret_hex: [2 * @sizeOf(wire_crypto.PairingSecret)]u8,
    session_id_hex: [2 * @sizeOf(wire_crypto.SessionId)]u8,
    share_hex: [2 * @sizeOf(wire_crypto.Share)]u8,
};

fn startPairing() !Started {
    var started: Started = undefined;

    try testing.expect(atolla_controller_start_pairing(
        "19524002",
        8,
        example.controller_id,
        example.controller_id.len,
        example.controller_name,
        example.controller_name.len,
        example.player_id,
        example.player_id.len,
        &started.secret_hex,
        &started.session_id_hex,
        &started.share_hex,
    ));

    return started;
}

const Finished = struct {
    initiator_confirmation_hex: [2 * @sizeOf(wire_crypto.Confirmation)]u8,
    responder_confirmation_hex: [2 * @sizeOf(wire_crypto.Confirmation)]u8,
    token: wire_crypto.Token,
};

fn finishPairing(started: Started, responder_share_hex: []const u8) ?Finished {
    var finished: Finished = undefined;

    const finished_ok = atolla_controller_finish_pairing(
        &started.secret_hex,
        started.secret_hex.len,
        &started.session_id_hex,
        started.session_id_hex.len,
        &started.share_hex,
        started.share_hex.len,
        responder_share_hex.ptr,
        responder_share_hex.len,
        &finished.initiator_confirmation_hex,
        &finished.responder_confirmation_hex,
        &finished.token,
    );

    return if (finished_ok) finished else null;
}

fn decoded(comptime length: usize, hex: []const u8) ![length]u8 {
    var bytes: [length]u8 = undefined;
    _ = try std.fmt.hexToBytes(&bytes, hex);

    return bytes;
}

test "controller_crypto: a signed request carries a mac over what was sent" {
    const body = "{\"command\":\"play\"}";
    const signed = sign(example.token, "/media-server", body, example.boot_hex).?;
    const signature = wire_crypto.parseSignature(signed.text()).?;

    var body_hash: wire_crypto.BodyHash = undefined;
    std.crypto.hash.sha2.Sha256.hash(body, &body_hash, .{});

    try testing.expectEqual(try decoded(16, example.boot_hex), signature.boot);
    try testing.expectEqual(1234567, signature.time_ms);
    try testing.expectEqual(try decoded(16, &signed.nonce_hex), signature.nonce);
    try testing.expectEqual(body_hash, signature.body);
    try testing.expectEqual(
        wire_crypto.requestMac(example.token.*, "PUT", "/media-server", signature.boot, 1234567, signature.nonce, body_hash),
        signature.mac,
    );
}

test "controller_crypto: each signed request has its own nonce" {
    const first = sign(example.token, "/state", "", example.boot_hex).?;
    const second = sign(example.token, "/state", "", example.boot_hex).?;

    try testing.expect(!std.mem.eql(u8, &first.nonce_hex, &second.nonce_hex));
}

test "controller_crypto: a request signs a target from any route" {
    try testing.expect(sign(example.token, "/state?since=42", "", example.boot_hex) != null);
    try testing.expect(sign(example.token, "/media/track_1-A", "", example.boot_hex) != null);
    try testing.expect(sign(example.token, "/pair/confirm", "", example.boot_hex) != null);
}

test "controller_crypto: a request refuses a target outside the routes' characters" {
    try testing.expectEqual(null, sign(example.token, "/state?since=1 2", "", example.boot_hex));
    try testing.expectEqual(null, sign(example.token, "/media/caf%C3%A9", "", example.boot_hex));
    try testing.expectEqual(null, sign(example.token, "/state#top", "", example.boot_hex));
}

test "controller_crypto: a request refuses a token or boot of the wrong shape" {
    try testing.expectEqual(null, sign(example.token[0..63], "/state", "", example.boot_hex));
    try testing.expectEqual(null, sign(example.token, "/state", "", example.boot_hex[0..30]));
    try testing.expectEqual(null, sign(example.token, "/state", "", "zz112233445566778899aabbccddeeff"));
}

test "controller_crypto: a request refuses a header buffer too small for a signature" {
    var header: [wire_crypto.signature_max_bytes - 1]u8 = undefined;
    var header_len: usize = 0;
    var nonce_hex: [32]u8 = undefined;

    try testing.expect(!atolla_controller_sign_request(
        example.token,
        example.token.len,
        "GET",
        3,
        "/state",
        6,
        "",
        0,
        example.boot_hex,
        example.boot_hex.len,
        0,
        &header,
        header.len,
        &header_len,
        &nonce_hex,
    ));
}

test "controller_crypto: a stale refusal verifies only with the mac the speaker would send" {
    try testing.expect(verifyStale(example.stale_mac_hex));
    try testing.expect(!verifyStale("f7e19439d5a44ab29eeadc8c696ef1bf41703ff8f2710730f9bfc9a0a1c70e15"));
    try testing.expect(!verifyStale(example.stale_mac_hex[0..62]));
}

test "controller_crypto: a sealed body unseals to what was sealed" {
    const plaintext = "{\"accessToken\":\"jellyfin\"}";
    var sealed: [128]u8 = undefined;
    const sealed_len = atolla_controller_sealed_length(plaintext.len);
    try testing.expect(seal(plaintext, sealed[0..sealed_len]));

    var buffer: [128]u8 = undefined;
    const capacity = atolla_controller_unsealed_capacity(sealed_len);
    try testing.expect(capacity >= plaintext.len);

    try testing.expectEqualStrings(plaintext, unseal(sealed[0..sealed_len], example.media_server_ad, buffer[0..capacity]).?);
}

test "controller_crypto: a seal refuses an output of the wrong length" {
    var sealed: [128]u8 = undefined;

    try testing.expect(!seal("{}", sealed[0 .. atolla_controller_sealed_length(2) - 1]));
    try testing.expect(!seal("{}", sealed[0 .. atolla_controller_sealed_length(2) + 1]));
}

test "controller_crypto: a sealed body refuses to unseal when changed, garbled or under another ad" {
    const plaintext = "{\"accessToken\":\"jellyfin\"}";
    var sealed: [128]u8 = undefined;
    const sealed_len = atolla_controller_sealed_length(plaintext.len);
    try testing.expect(seal(plaintext, sealed[0..sealed_len]));

    var buffer: [128]u8 = undefined;

    var tampered = sealed;
    tampered[10] = if (tampered[10] == 'A') 'B' else 'A';

    try testing.expectEqual(null, unseal(tampered[0..sealed_len], example.media_server_ad, &buffer));
    try testing.expectEqual(null, unseal(sealed[0..sealed_len], "POST /command", &buffer));
    try testing.expectEqual(null, unseal("not base64!", example.media_server_ad, &buffer));
    try testing.expectEqual(null, unseal(sealed[0..sealed_len], example.media_server_ad, buffer[0 .. plaintext.len - 1]));
}

test "controller_crypto: a started pairing finishes with the keys the speaker derives" {
    const started = try startPairing();

    const session_id = try decoded(16, &started.session_id_hex);
    const identities: []const []const u8 = &.{ example.controller_id, example.controller_name, example.player_id };
    const speaker_secret = try wire_crypto.randomPairingSecret(testing.io);
    const speaker_share = try wire_crypto.pairingShare(speaker_secret, "19524002", identities, &session_id);
    const speaker = try wire_crypto.responderKeys(
        speaker_secret,
        &session_id,
        try decoded(32, &started.share_hex),
        speaker_share,
    );

    const finished = finishPairing(started, &std.fmt.bytesToHex(speaker_share, .lower)).?;

    try testing.expectEqualStrings(
        &std.fmt.bytesToHex(speaker.initiator_confirmation, .lower),
        &finished.initiator_confirmation_hex,
    );
    try testing.expectEqualStrings(
        &std.fmt.bytesToHex(speaker.responder_confirmation, .lower),
        &finished.responder_confirmation_hex,
    );
    try testing.expectEqualStrings(&speaker.token, &finished.token);
}

test "controller_crypto: each started pairing has its own secret and session" {
    const first = try startPairing();
    const second = try startPairing();

    try testing.expect(!std.mem.eql(u8, &first.secret_hex, &second.secret_hex));
    try testing.expect(!std.mem.eql(u8, &first.session_id_hex, &second.session_id_hex));
}

test "controller_crypto: a pairing refuses to finish on its own share sent back" {
    const started = try startPairing();

    try testing.expectEqual(null, finishPairing(started, &started.share_hex));
}

test "controller_crypto: a pairing refuses to finish on a share of the wrong shape" {
    const started = try startPairing();

    try testing.expectEqual(null, finishPairing(started, started.share_hex[0..62]));
}

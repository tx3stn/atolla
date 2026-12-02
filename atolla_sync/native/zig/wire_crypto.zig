const std = @import("std");

const HkdfSha512 = std.crypto.kdf.hkdf.HkdfSha512;
const HmacSha256 = std.crypto.auth.hmac.sha2.HmacSha256;
const HmacSha512 = std.crypto.auth.hmac.sha2.HmacSha512;
const Ristretto255 = std.crypto.ecc.Ristretto255;
const Sha256 = std.crypto.hash.sha2.Sha256;
const Sha512 = std.crypto.hash.sha2.Sha512;
const XChaCha20Poly1305 = std.crypto.aead.chacha_poly.XChaCha20Poly1305;

pub const BodyHash = [Sha256.digest_length]u8;
pub const BootId = [16]u8;
pub const Confirmation = [HmacSha512.mac_length]u8;
pub const Mac = [HmacSha256.mac_length]u8;
pub const PairingSecret = [32]u8;
pub const RequestNonce = [16]u8;
pub const SealNonce = [XChaCha20Poly1305.nonce_length]u8;
pub const SessionId = [16]u8;
pub const Share = [Ristretto255.encoded_length]u8;
pub const Token = [64]u8;

pub const InvalidShare = error{InvalidShare};
pub const UnsealError = error{ AuthenticationFailed, NoSpaceLeft };

pub const PairingKeys = struct {
    initiator_confirmation: Confirmation,
    responder_confirmation: Confirmation,
    token: Token,
};

pub const Signature = struct {
    body: BodyHash,
    boot: BootId,
    mac: Mac,
    nonce: RequestNonce,
    time_ms: u64,
};

const boot_label = "boot=";
const time_label = ", time=";
const nonce_label = ", nonce=";
const body_label = ", body=";
const mac_label = ", mac=";
const max_time_digits = 20;

const confirmation_label = "CPaceMac";
const generator_label = "CPaceRistretto255";
const session_key_label = "CPaceRistretto255_ISK";
const request_label = "atolla-request-1";
const seal_label = "atolla-seal-1";
const stale_refusal_label = "atolla-stale-1";
const token_label = "atolla controller token";

const max_length_prefix_bytes = 10;

pub const seal_overhead = XChaCha20Poly1305.nonce_length + XChaCha20Poly1305.tag_length;

pub const signature_max_bytes = boot_label.len + 2 * @sizeOf(BootId) +
    time_label.len + max_time_digits +
    nonce_label.len + 2 * @sizeOf(RequestNonce) +
    body_label.len + 2 * @sizeOf(BodyHash) +
    mac_label.len + 2 * @sizeOf(Mac);

pub fn formatSignature(buffer: *[signature_max_bytes]u8, signature: Signature) []const u8 {
    return std.mem.print(buffer, boot_label ++ "{s}" ++ time_label ++ "{d}" ++ nonce_label ++ "{s}" ++
        body_label ++ "{s}" ++ mac_label ++ "{s}", .{
        &std.fmt.bytesToHex(signature.boot, .lower),
        signature.time_ms,
        &std.fmt.bytesToHex(signature.nonce, .lower),
        &std.fmt.bytesToHex(signature.body, .lower),
        &std.fmt.bytesToHex(signature.mac, .lower),
    }) catch unreachable;
}

pub fn initiatorKeys(
    secret: PairingSecret,
    session_id: []const u8,
    initiator_share: Share,
    responder_share: Share,
) InvalidShare!PairingKeys {
    if (std.mem.eql(u8, &initiator_share, &responder_share)) return error.InvalidShare;

    const shared = try sharedPoint(secret, responder_share);

    return deriveKeys(session_id, shared, initiator_share, responder_share);
}

pub fn lengthPrefixed(buffer: []u8, parts: []const []const u8) error{NoSpaceLeft}![]u8 {
    var writer: std.Io.Writer = .fixed(buffer);
    var prefix: [max_length_prefix_bytes]u8 = undefined;

    for (parts) |part| {
        writer.writeAll(lengthPrefix(&prefix, part.len)) catch return error.NoSpaceLeft;
        writer.writeAll(part) catch return error.NoSpaceLeft;
    }

    return writer.buffered();
}

pub fn pairingShare(
    secret: PairingSecret,
    code: []const u8,
    identities: []const []const u8,
    session_id: []const u8,
) InvalidShare!Share {
    const generator = pairingGenerator(code, identities, session_id);
    const share = generator.mul(secret) catch return error.InvalidShare;

    return share.toBytes();
}

pub fn parseSignature(text: []const u8) ?Signature {
    var rest = text;

    const boot = takeHex(@sizeOf(BootId), &rest, boot_label) orelse return null;
    const time_ms = takeTimeMs(&rest) orelse return null;
    const nonce = takeHex(@sizeOf(RequestNonce), &rest, nonce_label) orelse return null;
    const body = takeHex(@sizeOf(BodyHash), &rest, body_label) orelse return null;
    const mac = takeHex(@sizeOf(Mac), &rest, mac_label) orelse return null;

    if (rest.len != 0) return null;

    return .{ .body = body, .boot = boot, .mac = mac, .nonce = nonce, .time_ms = time_ms };
}

pub fn randomPairingSecret(io: std.Io) std.Io.RandomSecureError!PairingSecret {
    while (true) {
        var bytes: [64]u8 = undefined;
        try io.randomSecure(&bytes);

        const secret = Ristretto255.scalar.reduce64(bytes);
        if (!std.mem.allEqual(u8, &secret, 0)) return secret;
    }
}

pub fn requestMac(
    token: Token,
    method: []const u8,
    target: []const u8,
    boot: BootId,
    time_ms: u64,
    nonce: RequestNonce,
    body: BodyHash,
) Mac {
    var state = HmacSha256.init(&keyFor(token, request_label));

    updateLengthPrefixed(&state, request_label);
    updateLengthPrefixed(&state, method);
    updateLengthPrefixed(&state, target);
    updateLengthPrefixed(&state, &boot);
    updateLengthPrefixed(&state, &std.mem.toBytes(std.mem.nativeToBig(u64, time_ms)));
    updateLengthPrefixed(&state, &nonce);
    updateLengthPrefixed(&state, &body);

    return state.finalResult();
}

pub fn responderKeys(
    secret: PairingSecret,
    session_id: []const u8,
    initiator_share: Share,
    responder_share: Share,
) InvalidShare!PairingKeys {
    const shared = try sharedPoint(secret, initiator_share);

    return deriveKeys(session_id, shared, initiator_share, responder_share);
}

pub fn seal(sealed: []u8, plaintext: []const u8, ad: []const u8, nonce: SealNonce, token: Token) void {
    std.debug.assert(sealed.len == plaintext.len + seal_overhead);

    const ciphertext = sealed[XChaCha20Poly1305.nonce_length..][0..plaintext.len];
    const tag = sealed[XChaCha20Poly1305.nonce_length + plaintext.len ..][0..XChaCha20Poly1305.tag_length];

    sealed[0..XChaCha20Poly1305.nonce_length].* = nonce;
    XChaCha20Poly1305.encrypt(ciphertext, tag, plaintext, ad, nonce, keyFor(token, seal_label));
}

pub fn staleRefusalMac(token: Token, boot: BootId, time_ms: u64, nonce: RequestNonce) Mac {
    var state = HmacSha256.init(&keyFor(token, stale_refusal_label));

    updateLengthPrefixed(&state, stale_refusal_label);
    updateLengthPrefixed(&state, &boot);
    updateLengthPrefixed(&state, &std.mem.toBytes(std.mem.nativeToBig(u64, time_ms)));
    updateLengthPrefixed(&state, &nonce);

    return state.finalResult();
}

pub fn unseal(buffer: []u8, sealed: []const u8, ad: []const u8, token: Token) UnsealError![]u8 {
    if (sealed.len < seal_overhead) return error.AuthenticationFailed;

    const length = sealed.len - seal_overhead;
    if (buffer.len < length) return error.NoSpaceLeft;

    const nonce = sealed[0..XChaCha20Poly1305.nonce_length].*;
    const ciphertext = sealed[XChaCha20Poly1305.nonce_length..][0..length];
    const tag = sealed[XChaCha20Poly1305.nonce_length + length ..][0..XChaCha20Poly1305.tag_length].*;
    const plaintext = buffer[0..length];

    try XChaCha20Poly1305.decrypt(plaintext, ciphertext, tag, ad, nonce, keyFor(token, seal_label));

    return plaintext;
}

fn confirmation(mac_key: [Sha512.digest_length]u8, share: Share) Confirmation {
    var state = HmacSha512.init(&mac_key);

    updateLengthPrefixed(&state, &share);
    updateLengthPrefixed(&state, "");

    return state.finalResult();
}

fn deriveKeys(session_id: []const u8, shared: Share, initiator_share: Share, responder_share: Share) PairingKeys {
    const session_key = intermediateSessionKey(session_id, shared, initiator_share, "", responder_share, "");

    var mac_key_hash = Sha512.init(.{});
    mac_key_hash.update(confirmation_label);
    mac_key_hash.update(session_id);
    mac_key_hash.update(&session_key);
    const mac_key = mac_key_hash.finalResult();

    var token: [32]u8 = undefined;
    HkdfSha512.expand(&token, token_label, HkdfSha512.extract("", &session_key));

    return .{
        .initiator_confirmation = confirmation(mac_key, initiator_share),
        .responder_confirmation = confirmation(mac_key, responder_share),
        .token = std.fmt.bytesToHex(token, .lower),
    };
}

fn hexValue(digit: u8) ?u8 {
    return switch (digit) {
        '0'...'9' => digit - '0',
        'a'...'f' => digit - 'a' + 10,
        else => null,
    };
}

fn intermediateSessionKey(
    session_id: []const u8,
    shared: Share,
    initiator_share: Share,
    initiator_ad: []const u8,
    responder_share: Share,
    responder_ad: []const u8,
) [Sha512.digest_length]u8 {
    var hash = Sha512.init(.{});

    updateLengthPrefixed(&hash, session_key_label);
    updateLengthPrefixed(&hash, session_id);
    updateLengthPrefixed(&hash, &shared);
    updateLengthPrefixed(&hash, &initiator_share);
    updateLengthPrefixed(&hash, initiator_ad);
    updateLengthPrefixed(&hash, &responder_share);
    updateLengthPrefixed(&hash, responder_ad);

    return hash.finalResult();
}

fn keyFor(token: Token, label: []const u8) Mac {
    var key: Mac = undefined;
    HmacSha256.create(&key, label, &token);

    return key;
}

fn lengthPrefix(buffer: *[max_length_prefix_bytes]u8, length: usize) []const u8 {
    var writer: std.Io.Writer = .fixed(buffer);
    writer.writeUleb128(length) catch unreachable;

    return writer.buffered();
}

fn pairingGenerator(code: []const u8, identities: []const []const u8, session_id: []const u8) Ristretto255 {
    var prefix: [max_length_prefix_bytes]u8 = undefined;

    var identities_length: usize = 0;
    for (identities) |identity| identities_length += lengthPrefix(&prefix, identity.len).len + identity.len;

    const zeros: [Sha512.block_length]u8 = @splat(0);
    const padding_length = Sha512.block_length -|
        (lengthPrefix(&prefix, code.len).len + code.len + lengthPrefix(&prefix, generator_label.len).len +
            generator_label.len + 1);

    var hash = Sha512.init(.{});

    updateLengthPrefixed(&hash, generator_label);
    updateLengthPrefixed(&hash, code);
    updateLengthPrefixed(&hash, zeros[0..padding_length]);
    hash.update(lengthPrefix(&prefix, identities_length));
    for (identities) |identity| updateLengthPrefixed(&hash, identity);
    updateLengthPrefixed(&hash, session_id);

    return Ristretto255.fromUniform(hash.finalResult());
}

fn sharedPoint(secret: PairingSecret, share: Share) InvalidShare!Share {
    const point = Ristretto255.fromBytes(share) catch return error.InvalidShare;
    const shared = point.mul(secret) catch return error.InvalidShare;
    const encoded = shared.toBytes();

    if (std.mem.allEqual(u8, &encoded, 0)) return error.InvalidShare;

    return encoded;
}

fn takeHex(comptime length: usize, rest: *[]const u8, label: []const u8) ?[length]u8 {
    if (!std.mem.startsWith(u8, rest.*, label)) return null;

    const digits = rest.*[label.len..];
    if (digits.len < 2 * length) return null;

    var bytes: [length]u8 = undefined;
    for (&bytes, 0..) |*byte, index| {
        const high = hexValue(digits[2 * index]) orelse return null;
        const low = hexValue(digits[2 * index + 1]) orelse return null;

        byte.* = high << 4 | low;
    }

    rest.* = digits[2 * length ..];

    return bytes;
}

fn takeTimeMs(rest: *[]const u8) ?u64 {
    if (!std.mem.startsWith(u8, rest.*, time_label)) return null;

    const after = rest.*[time_label.len..];
    const digits = after[0 .. std.mem.indexOfNone(u8, after, "0123456789") orelse after.len];

    if (digits.len == 0 or digits.len > max_time_digits) return null;
    if (digits.len > 1 and digits[0] == '0') return null;

    const time_ms = std.fmt.parseInt(u64, digits, 10) catch return null;
    rest.* = after[digits.len..];

    return time_ms;
}

fn updateLengthPrefixed(state: anytype, bytes: []const u8) void {
    var prefix: [max_length_prefix_bytes]u8 = undefined;

    state.update(lengthPrefix(&prefix, bytes.len));
    state.update(bytes);
}

const testing = std.testing;

fn hex(comptime text: []const u8) [text.len / 2]u8 {
    var bytes: [text.len / 2]u8 = undefined;
    _ = std.fmt.hexToBytes(&bytes, text) catch unreachable;
    return bytes;
}

fn seed(comptime bytes: []const u8) []const u8 {
    const encoded = comptime encoded: {
        const length: [4]u8 = @bitCast(@as(u32, bytes.len));

        break :encoded length ++ bytes[0..bytes.len].*;
    };

    return &encoded;
}

const vector_code = "Password";
const vector_identities: []const []const u8 = &.{ "A_initiator", "B_responder" };
const vector_session_id = hex("7e4b4791d6a8ef019b936c79fb7f2c57");
const vector_generator = hex("222b6b195fe84b1652badb6f6a3ae3d24341e7306967f0b8115b40d5698c7e56");
const vector_initiator_secret = hex("da3d23700a9e5699258aef94dc060dfda5ebb61f02a5ea77fad53f4ff0976d08");
const vector_initiator_share = hex("d6bac480f2c386c394efc7c47adb9925dcd2630b64f240c50f8d0eec482b9157");
const vector_responder_secret = hex("d2316b454718c35362d83d69df6320f38578ed5984651435e2949762d900b80d");
const vector_responder_share = hex("3ea7e0b19560d7c0b0f5734f63b955286dfa8232b5ebe63324e2d9e7433f7258");
const vector_shared = hex("80b69a8a76457ab6a4d7f887a4bf6b55a2f80ac19c333f917a05fc9887c8b40f");
const vector_session_key = hex("b69effbf61b51d56401c0f65601abe428de8206feaaf0e32198896dcae7b35cd" ++
    "2b38950a39dfd5d4a79164614c2984f7daa460b588c1e80c3fa2068af7900447");

const valid_secret = hex("7cd0e075fa7955ba52c02759a6c90dbbfc10e6d40aea8d283e407d88cf538a05");
const valid_point = hex("2c3c6b8c4f3800e7aef6864025b4ed79bd599117e427c41bd47d93d654b4a51c");
const valid_product = hex("7c13645fe790a468f62c39beb7388e541d8405d1ade69d1778c5fe3e7f6b600e");
const invalid_point = hex("2b3c6b8c4f3800e7aef6864025b4ed79bd599117e427c41bd47d93d654b4a51c");
const identity_point: Share = @splat(0);

const minted: Token = "7c1e5a9b3d8f204617ca0be9352d8f7461a0c3d95e28b7f4016cad3928bf5e7d".*;
const other_token: Token = "0000000000000000000000000000000000000000000000000000000000000001".*;
const signed_boot = hex("00112233445566778899aabbccddeeff");
const signed_nonce = hex("0f0e0d0c0b0a09080706050403020100");
const signed_time_ms: u64 = 1234567;

fn signedBody() BodyHash {
    var body: BodyHash = undefined;
    Sha256.hash("{}", &body, .{});

    return body;
}

const media_server_ad = "PUT /media-server";
const seal_nonce: SealNonce = @splat(7);
const sealed_plaintext = "{\"accessToken\":\"jellyfin\"}";

fn sealedPlaintext() [sealed_plaintext.len + seal_overhead]u8 {
    var sealed: [sealed_plaintext.len + seal_overhead]u8 = undefined;
    seal(&sealed, sealed_plaintext, media_server_ad, seal_nonce, minted);

    return sealed;
}

test "wire_crypto: length prefixing matches the draft's lv_cat vector" {
    var buffer: [16]u8 = undefined;

    try testing.expectEqualSlices(
        u8,
        &hex("043132333401350003363738"),
        try lengthPrefixed(&buffer, &.{ "1234", "5", "", "678" }),
    );
    try testing.expectEqualSlices(u8, &hex("00"), try lengthPrefixed(&buffer, &.{""}));
}

test "wire_crypto: length prefixing takes a second length byte from 128" {
    var part: [128]u8 = undefined;
    for (&part, 0..) |*byte, index| byte.* = @intCast(index);

    var buffer: [256]u8 = undefined;

    const short = try lengthPrefixed(&buffer, &.{part[0..127]});
    try testing.expectEqual(0x7f, short[0]);
    try testing.expectEqual(128, short.len);

    const long = try lengthPrefixed(&buffer, &.{&part});
    try testing.expectEqualSlices(u8, &.{ 0x80, 0x01 }, long[0..2]);
    try testing.expectEqual(130, long.len);
}

test "wire_crypto: length prefixing refuses a buffer too small for its parts" {
    var buffer: [4]u8 = undefined;

    try testing.expectError(error.NoSpaceLeft, lengthPrefixed(&buffer, &.{"1234"}));
}

test "wire_crypto: the generator matches the draft's vector" {
    const generator = pairingGenerator(vector_code, vector_identities, &vector_session_id);

    try testing.expectEqual(vector_generator, generator.toBytes());
}

test "wire_crypto: each side's share matches the draft's vector" {
    try testing.expectEqual(
        vector_initiator_share,
        try pairingShare(vector_initiator_secret, vector_code, vector_identities, &vector_session_id),
    );
    try testing.expectEqual(
        vector_responder_share,
        try pairingShare(vector_responder_secret, vector_code, vector_identities, &vector_session_id),
    );
}

test "wire_crypto: both sides reach the draft's shared point" {
    try testing.expectEqual(vector_shared, try sharedPoint(vector_initiator_secret, vector_responder_share));
    try testing.expectEqual(vector_shared, try sharedPoint(vector_responder_secret, vector_initiator_share));
}

test "wire_crypto: the intermediate session key matches the draft's vector" {
    try testing.expectEqual(vector_session_key, intermediateSessionKey(
        &vector_session_id,
        vector_shared,
        vector_initiator_share,
        "ADa",
        vector_responder_share,
        "ADb",
    ));
}

test "wire_crypto: a valid point multiplies as the draft says" {
    try testing.expectEqual(valid_product, try sharedPoint(valid_secret, valid_point));
}

test "wire_crypto: an invalid or identity point is refused" {
    try testing.expectError(error.InvalidShare, sharedPoint(valid_secret, invalid_point));
    try testing.expectError(error.InvalidShare, sharedPoint(valid_secret, identity_point));

    try testing.expectError(error.InvalidShare, responderKeys(
        vector_responder_secret,
        &vector_session_id,
        invalid_point,
        vector_responder_share,
    ));
    try testing.expectError(error.InvalidShare, initiatorKeys(
        vector_initiator_secret,
        &vector_session_id,
        vector_initiator_share,
        identity_point,
    ));
}

test "wire_crypto: both sides derive the keys an independent implementation does" {
    const responder = try responderKeys(
        vector_responder_secret,
        &vector_session_id,
        vector_initiator_share,
        vector_responder_share,
    );
    const initiator = try initiatorKeys(
        vector_initiator_secret,
        &vector_session_id,
        vector_initiator_share,
        vector_responder_share,
    );

    try testing.expectEqual(responder, initiator);
    try testing.expectEqual(hex("0c7f3c641168a5349d401ff4edc2279feed5ffa64180847195fb9a272dd84f1d" ++
        "c064543549ef09e90c8519ebe6c22dfe741fefa9788291900049e108918ec570"), initiator.initiator_confirmation);
    try testing.expectEqual(hex("7689d3d0caf345cedfdd2584cb4a10a965b1d1458435924648ba6b8563d38437" ++
        "e12d80d7b497462470457c00490aa48a6fb46999ea81e58045e738a7790b5eda"), initiator.responder_confirmation);
    try testing.expectEqualStrings(
        "2e4099e1095d654ab34ea11611652f48fb69ab8757434cee1920a101bd0f8524",
        &initiator.token,
    );
}

test "wire_crypto: a different code derives different keys" {
    const responder_share = try pairingShare(
        vector_responder_secret,
        "Passwore",
        vector_identities,
        &vector_session_id,
    );
    const responder = try responderKeys(
        vector_responder_secret,
        &vector_session_id,
        vector_initiator_share,
        responder_share,
    );
    const initiator = try initiatorKeys(
        vector_initiator_secret,
        &vector_session_id,
        vector_initiator_share,
        responder_share,
    );

    try testing.expect(!std.mem.eql(u8, &responder.initiator_confirmation, &initiator.initiator_confirmation));
    try testing.expect(!std.mem.eql(u8, &responder.responder_confirmation, &initiator.responder_confirmation));
    try testing.expect(!std.mem.eql(u8, &responder.token, &initiator.token));
}

test "wire_crypto: different identities derive a different share" {
    const other = try pairingShare(
        vector_initiator_secret,
        vector_code,
        &.{ "A_initiator", "C_responder" },
        &vector_session_id,
    );

    try testing.expect(!std.mem.eql(u8, &vector_initiator_share, &other));
}

test "wire_crypto: the initiator refuses its own share sent back" {
    try testing.expectError(error.InvalidShare, initiatorKeys(
        vector_initiator_secret,
        &vector_session_id,
        vector_initiator_share,
        vector_initiator_share,
    ));
}

test "wire_crypto: a random pairing secret is never zero and differs each time" {
    const first = try randomPairingSecret(testing.io);
    const second = try randomPairingSecret(testing.io);

    try testing.expect(!std.mem.allEqual(u8, &first, 0));
    try testing.expect(!std.mem.eql(u8, &first, &second));
    try testing.expectEqual(first, Ristretto255.scalar.reduce(first));
}

test "wire_crypto: the request mac matches an independent implementation" {
    const mac = requestMac(minted, "PUT", "/media-server", signed_boot, signed_time_ms, signed_nonce, signedBody());

    try testing.expectEqual(hex("f9528edced718246a6238decfd52d7c3835dfdb856ea9049e6427425ab39b449"), mac);
}

test "wire_crypto: the request mac changes with each of its inputs" {
    const body = signedBody();
    const mac = requestMac(minted, "PUT", "/media-server", signed_boot, signed_time_ms, signed_nonce, body);

    var other_boot = signed_boot;
    other_boot[0] ^= 1;
    var other_nonce = signed_nonce;
    other_nonce[15] ^= 1;
    var other_body = body;
    other_body[31] ^= 1;

    const variants = [_]Mac{
        requestMac(other_token, "PUT", "/media-server", signed_boot, signed_time_ms, signed_nonce, body),
        requestMac(minted, "POST", "/media-server", signed_boot, signed_time_ms, signed_nonce, body),
        requestMac(minted, "PUT", "/media-serve", signed_boot, signed_time_ms, signed_nonce, body),
        requestMac(minted, "PUT", "/media-server", other_boot, signed_time_ms, signed_nonce, body),
        requestMac(minted, "PUT", "/media-server", signed_boot, signed_time_ms + 1, signed_nonce, body),
        requestMac(minted, "PUT", "/media-server", signed_boot, signed_time_ms, other_nonce, body),
        requestMac(minted, "PUT", "/media-server", signed_boot, signed_time_ms, signed_nonce, other_body),
    };

    for (variants) |variant| try testing.expect(!std.mem.eql(u8, &mac, &variant));
}

test "wire_crypto: the stale refusal mac matches an independent implementation" {
    const mac = staleRefusalMac(minted, signed_boot, signed_time_ms, signed_nonce);

    try testing.expectEqual(hex("f7e19439d5a44ab29eeadc8c696ef1bf41703ff8f2710730f9bfc9a0a1c70e14"), mac);
}

test "wire_crypto: a sealed body unseals with the token and ad it was sealed with" {
    const sealed = sealedPlaintext();
    var buffer: [sealed_plaintext.len]u8 = undefined;

    try testing.expectEqualStrings(sealed_plaintext, try unseal(&buffer, &sealed, media_server_ad, minted));
}

test "wire_crypto: a sealed body refuses to unseal once any byte changes" {
    const sealed = sealedPlaintext();
    var buffer: [sealed_plaintext.len]u8 = undefined;

    for (0..sealed.len) |index| {
        var tampered = sealed;
        tampered[index] ^= 1;

        try testing.expectError(error.AuthenticationFailed, unseal(&buffer, &tampered, media_server_ad, minted));
    }
}

test "wire_crypto: a sealed body refuses to unseal with another ad or token" {
    const sealed = sealedPlaintext();
    var buffer: [sealed_plaintext.len]u8 = undefined;

    try testing.expectError(error.AuthenticationFailed, unseal(&buffer, &sealed, "POST /command", minted));
    try testing.expectError(error.AuthenticationFailed, unseal(&buffer, &sealed, media_server_ad, other_token));
}

test "wire_crypto: a body shorter than the seal's overhead refuses to unseal" {
    var buffer: [16]u8 = undefined;
    const short: [seal_overhead - 1]u8 = @splat(0);

    try testing.expectError(error.AuthenticationFailed, unseal(&buffer, &short, media_server_ad, minted));
}

test "wire_crypto: a sealed body refuses to unseal into a buffer too small for it" {
    const sealed = sealedPlaintext();
    var buffer: [sealed_plaintext.len - 1]u8 = undefined;

    try testing.expectError(error.NoSpaceLeft, unseal(&buffer, &sealed, media_server_ad, minted));
}

const written_signature: Signature = .{
    .body = @splat(0xbb),
    .boot = @splat(0x0b),
    .mac = @splat(0xcc),
    .nonce = @splat(0x0a),
    .time_ms = 1234567,
};

const written_header = "boot=0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b, time=1234567, " ++
    "nonce=0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a, " ++
    "body=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb, " ++
    "mac=cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";

test "wire_crypto: a signature is written in its one form" {
    var buffer: [signature_max_bytes]u8 = undefined;

    try testing.expectEqualStrings(written_header, formatSignature(&buffer, written_signature));
}

test "wire_crypto: a signature reads back as it was written" {
    try testing.expectEqual(written_signature, parseSignature(written_header).?);

    var buffer: [signature_max_bytes]u8 = undefined;

    for ([_]u64{ 0, std.math.maxInt(u64) }) |time_ms| {
        var signature = written_signature;
        signature.time_ms = time_ms;

        try testing.expectEqual(signature, parseSignature(formatSignature(&buffer, signature)).?);
    }
}

fn replaced(comptime from: []const u8, comptime to: []const u8) []const u8 {
    const index = comptime std.mem.indexOf(u8, written_header, from).?;

    return written_header[0..index] ++ to ++ written_header[index + from.len ..];
}

test "wire_crypto: a signature header refuses anything but its exact form" {
    const refused = [_][]const u8{
        "",
        written_header ++ " ",
        " " ++ written_header,
        written_header ++ ", mac=cc",
        replaced("boot=0b", "boot=0B"),
        replaced("boot=0b", "boot=0"),
        replaced("time=1234567", "time=01234567"),
        replaced("time=1234567", "time="),
        replaced("time=1234567", "time=+1234567"),
        replaced("time=1234567", "time=1_234_567"),
        replaced("time=1234567", "time=18446744073709551616"),
        replaced(", time=", ",time="),
        replaced(", time=", ",  time="),
        replaced(", nonce=", ", once="),
        replaced("mac=cc", "mac=cg"),
        "time=1234567, boot=0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b" ++
            written_header[comptime std.mem.indexOf(u8, written_header, nonce_label).?..],
    };

    for (refused) |text| try testing.expectEqual(null, parseSignature(text));
}

test "wire_crypto: fuzz any signature header" {
    try testing.fuzz({}, readsAnySignature, .{ .corpus = &.{
        seed(written_header),
        seed(replaced("time=1234567", "time=0")),
        seed(replaced("boot=0b", "boot=0B")),
    } });
}

fn readsAnySignature(_: void, smith: *testing.Smith) !void {
    var input: [signature_max_bytes * 2]u8 = undefined;
    const text = input[0..smith.slice(&input)];

    const signature = parseSignature(text) orelse return;

    var buffer: [signature_max_bytes]u8 = undefined;
    try testing.expectEqualStrings(text, formatSignature(&buffer, signature));
}

test "wire_crypto: fuzz any sealed body" {
    try testing.fuzz({}, unsealsAnyBody, .{ .corpus = &.{
        seed(&@as([seal_overhead + 8]u8, @splat(0))),
        seed(&@as([seal_overhead - 1]u8, @splat(1))),
    } });
}

fn unsealsAnyBody(_: void, smith: *testing.Smith) !void {
    var input: [4 * 1024]u8 = undefined;
    const sealed = input[0..smith.slice(&input)];
    var buffer: [4 * 1024]u8 = undefined;

    _ = unseal(&buffer, sealed, media_server_ad, minted) catch return;
}

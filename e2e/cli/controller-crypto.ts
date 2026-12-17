import { createHash, createHmac, getRandomValues, hkdfSync, timingSafeEqual } from 'node:crypto';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { ristretto255, ristretto255_hasher } from '@noble/curves/ed25519.js';
import { bytesToNumberLE, numberToBytesLE } from '@noble/curves/utils.js';
import type {
	ControllerCrypto,
	PairingKeys,
	SignedRequest,
} from 'atolla_sync/src/api/ControllerCrypto';

const Point = ristretto255.Point;

const CONFIRMATION_LABEL = 'CPaceMac';
const GENERATOR_LABEL = 'CPaceRistretto255';
const REQUEST_LABEL = 'atolla-request-1';
const SEAL_LABEL = 'atolla-seal-1';
const SESSION_KEY_LABEL = 'CPaceRistretto255_ISK';
const STALE_REFUSAL_LABEL = 'atolla-stale-1';
const TOKEN_LABEL = 'atolla controller token';

const NONCE_BYTES = 16;
const SCALAR_BYTES = 32;
const SEAL_NONCE_BYTES = 24;
const SEAL_TAG_BYTES = 16;
const SESSION_ID_BYTES = 16;
const SHA512_BLOCK_BYTES = 128;
const TOKEN_BYTES = 32;

const BOOT = /^[0-9a-f]{32}$/;
const ROUTE_TARGET = /^[A-Za-z0-9/?=_-]+$/;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function fromHex(hex: string): Uint8Array {
	return Uint8Array.from(Buffer.from(hex, 'hex'));
}

function toHex(bytes: Uint8Array): string {
	return Buffer.from(bytes).toString('hex');
}

function keyFor(token: string, label: string): Buffer {
	return createHmac('sha256', token).update(label).digest();
}

function lengthPrefix(length: number): Uint8Array {
	const prefix: Array<number> = [];
	let remaining = length;

	do {
		const low = remaining & 0x7f;
		remaining = Math.floor(remaining / 0x80);
		prefix.push(remaining > 0 ? low | 0x80 : low);
	} while (remaining > 0);

	return Uint8Array.from(prefix);
}

function timeBytes(timeMs: number): Uint8Array {
	const bytes = new Uint8Array(8);
	new DataView(bytes.buffer).setBigUint64(0, BigInt(timeMs));

	return bytes;
}

function confirmation(macKey: Uint8Array, share: Uint8Array): string {
	return toHex(
		createHmac('sha512', macKey)
			.update(
				lengthPrefixed([
					share,
					new Uint8Array(0),
				]),
			)
			.digest(),
	);
}

function randomPairingSecret(): Uint8Array {
	for (;;) {
		const scalar = Point.Fn.create(bytesToNumberLE(getRandomValues(new Uint8Array(64))));
		if (scalar !== 0n) {
			return numberToBytesLE(scalar, SCALAR_BYTES);
		}
	}
}

export function initiatorKeys(
	secret: Uint8Array,
	sessionId: Uint8Array,
	initiatorShare: Uint8Array,
	responderShare: Uint8Array,
): PairingKeys | undefined {
	if (Buffer.from(initiatorShare).equals(responderShare)) {
		return undefined;
	}

	const shared = sharedPoint(secret, responderShare);
	if (shared === undefined) {
		return undefined;
	}

	const sessionKey = intermediateSessionKey(
		sessionId,
		shared,
		initiatorShare,
		new Uint8Array(0),
		responderShare,
		new Uint8Array(0),
	);
	const macKey = createHash('sha512')
		.update(CONFIRMATION_LABEL)
		.update(sessionId)
		.update(sessionKey)
		.digest();
	const token = new Uint8Array(
		hkdfSync('sha512', sessionKey, new Uint8Array(0), TOKEN_LABEL, TOKEN_BYTES),
	);

	return {
		initiatorConfirmation: confirmation(macKey, initiatorShare),
		responderConfirmation: confirmation(macKey, responderShare),
		token: toHex(token),
	};
}

export function intermediateSessionKey(
	sessionId: Uint8Array,
	shared: Uint8Array,
	initiatorShare: Uint8Array,
	initiatorAd: Uint8Array,
	responderShare: Uint8Array,
	responderAd: Uint8Array,
): Uint8Array {
	return createHash('sha512')
		.update(
			lengthPrefixed([
				encoder.encode(SESSION_KEY_LABEL),
				sessionId,
				shared,
				initiatorShare,
				initiatorAd,
				responderShare,
				responderAd,
			]),
		)
		.digest();
}

export function lengthPrefixed(parts: Array<Uint8Array>): Uint8Array {
	return Buffer.concat(
		parts.flatMap((part) => [
			lengthPrefix(part.length),
			part,
		]),
	);
}

export function pairingGenerator(
	code: Uint8Array,
	identities: Array<Uint8Array>,
	sessionId: Uint8Array,
): InstanceType<typeof Point> {
	const label = encoder.encode(GENERATOR_LABEL);
	const padding = Math.max(
		0,
		SHA512_BLOCK_BYTES -
			(lengthPrefix(code.length).length +
				code.length +
				lengthPrefix(label.length).length +
				label.length +
				1),
	);
	const hash = createHash('sha512')
		.update(
			lengthPrefixed([
				label,
				code,
				new Uint8Array(padding),
				lengthPrefixed(identities),
				sessionId,
			]),
		)
		.digest();

	const deriveToCurve = ristretto255_hasher.deriveToCurve;
	if (deriveToCurve === undefined) {
		throw new Error('@noble/curves has no ristretto255 element derivation');
	}

	return deriveToCurve(hash);
}

export function pairingShare(
	secret: Uint8Array,
	code: Uint8Array,
	identities: Array<Uint8Array>,
	sessionId: Uint8Array,
): Uint8Array {
	return pairingGenerator(code, identities, sessionId).multiply(bytesToNumberLE(secret)).toBytes();
}

export function requestMac(
	token: string,
	method: string,
	target: string,
	boot: Uint8Array,
	timeMs: number,
	nonce: Uint8Array,
	body: Uint8Array,
): Uint8Array {
	return createHmac('sha256', keyFor(token, REQUEST_LABEL))
		.update(
			lengthPrefixed([
				encoder.encode(REQUEST_LABEL),
				encoder.encode(method),
				encoder.encode(target),
				boot,
				timeBytes(timeMs),
				nonce,
				body,
			]),
		)
		.digest();
}

export function signBytes(
	token: string,
	method: string,
	target: string,
	body: Uint8Array,
	boot: string,
	timeMs: number,
): SignedRequest {
	if (!ROUTE_TARGET.test(target) || !BOOT.test(boot)) {
		throw new Error(`signBytes: refused ${method} ${target}`);
	}

	const nonce = getRandomValues(new Uint8Array(NONCE_BYTES));
	const bodyHash = createHash('sha256').update(body).digest();
	const mac = requestMac(token, method, target, fromHex(boot), timeMs, nonce, bodyHash);

	return {
		header: `boot=${boot}, time=${timeMs}, nonce=${toHex(nonce)}, body=${toHex(bodyHash)}, mac=${toHex(mac)}`,
		nonce: toHex(nonce),
	};
}

export function sharedPoint(secret: Uint8Array, share: Uint8Array): Uint8Array | undefined {
	let point: InstanceType<typeof Point>;
	try {
		point = Point.fromBytes(share);
	} catch {
		return undefined;
	}

	if (point.is0()) {
		return undefined;
	}

	const shared = point.multiply(bytesToNumberLE(secret));

	return shared.is0() ? undefined : shared.toBytes();
}

export function staleRefusalMac(
	token: string,
	boot: Uint8Array,
	timeMs: number,
	nonce: Uint8Array,
): Uint8Array {
	return createHmac('sha256', keyFor(token, STALE_REFUSAL_LABEL))
		.update(
			lengthPrefixed([
				encoder.encode(STALE_REFUSAL_LABEL),
				boot,
				timeBytes(timeMs),
				nonce,
			]),
		)
		.digest();
}

export const controllerCrypto: ControllerCrypto = {
	finishPairing(secret, sessionId, initiatorShare, responderShare) {
		return initiatorKeys(
			fromHex(secret),
			fromHex(sessionId),
			fromHex(initiatorShare),
			fromHex(responderShare),
		);
	},

	seal(token, ad, plaintext) {
		const nonce = getRandomValues(new Uint8Array(SEAL_NONCE_BYTES));
		const sealed = xchacha20poly1305(keyFor(token, SEAL_LABEL), nonce, encoder.encode(ad)).encrypt(
			encoder.encode(plaintext),
		);

		return Buffer.concat([
			nonce,
			sealed,
		]).toString('base64');
	},

	signRequest(token, method, target, body, boot, timeMs) {
		return signBytes(token, method, target, encoder.encode(body), boot, timeMs);
	},

	startPairing(code, controllerId, controllerName, playerId) {
		const secret = randomPairingSecret();
		const sessionId = getRandomValues(new Uint8Array(SESSION_ID_BYTES));
		const identities = [
			controllerId,
			controllerName,
			playerId,
		].map((identity) => encoder.encode(identity));
		const share = pairingShare(secret, encoder.encode(code), identities, sessionId);

		return {
			secret: toHex(secret),
			sessionId: toHex(sessionId),
			share: toHex(share),
		};
	},

	unseal(token, ad, sealed) {
		const raw = Buffer.from(sealed, 'base64');
		if (raw.length < SEAL_NONCE_BYTES + SEAL_TAG_BYTES) {
			return undefined;
		}

		try {
			const plaintext = xchacha20poly1305(
				keyFor(token, SEAL_LABEL),
				raw.subarray(0, SEAL_NONCE_BYTES),
				encoder.encode(ad),
			).decrypt(raw.subarray(SEAL_NONCE_BYTES));

			return decoder.decode(plaintext);
		} catch {
			return undefined;
		}
	},

	verifyStaleRefusal(token, boot, timeMs, nonce, mac) {
		const given = fromHex(mac);
		const expected = staleRefusalMac(token, fromHex(boot), timeMs, fromHex(nonce));

		return given.length === expected.length && timingSafeEqual(given, expected);
	},
};

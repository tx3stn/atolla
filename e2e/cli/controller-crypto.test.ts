import { describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import {
	controllerCrypto,
	initiatorKeys,
	intermediateSessionKey,
	lengthPrefixed,
	pairingGenerator,
	pairingShare,
	requestMac,
	sharedPoint,
	staleRefusalMac,
} from './controller-crypto';

const encoder = new TextEncoder();

function fromHex(hex: string): Uint8Array {
	return Uint8Array.from(Buffer.from(hex, 'hex'));
}

function toHex(bytes: Uint8Array): string {
	return Buffer.from(bytes).toString('hex');
}

const DRAFT = {
	code: encoder.encode('Password'),
	generator: '222b6b195fe84b1652badb6f6a3ae3d24341e7306967f0b8115b40d5698c7e56',
	identities: [
		encoder.encode('A_initiator'),
		encoder.encode('B_responder'),
	],
	initiatorSecret: fromHex('da3d23700a9e5699258aef94dc060dfda5ebb61f02a5ea77fad53f4ff0976d08'),
	initiatorShare: 'd6bac480f2c386c394efc7c47adb9925dcd2630b64f240c50f8d0eec482b9157',
	invalidPoint: fromHex('2b3c6b8c4f3800e7aef6864025b4ed79bd599117e427c41bd47d93d654b4a51c'),
	responderSecret: fromHex('d2316b454718c35362d83d69df6320f38578ed5984651435e2949762d900b80d'),
	responderShare: '3ea7e0b19560d7c0b0f5734f63b955286dfa8232b5ebe63324e2d9e7433f7258',
	sessionId: fromHex('7e4b4791d6a8ef019b936c79fb7f2c57'),
	sessionKey:
		'b69effbf61b51d56401c0f65601abe428de8206feaaf0e32198896dcae7b35cd' +
		'2b38950a39dfd5d4a79164614c2984f7daa460b588c1e80c3fa2068af7900447',
	shared: '80b69a8a76457ab6a4d7f887a4bf6b55a2f80ac19c333f917a05fc9887c8b40f',
	validPoint: fromHex('2c3c6b8c4f3800e7aef6864025b4ed79bd599117e427c41bd47d93d654b4a51c'),
	validProduct: '7c13645fe790a468f62c39beb7388e541d8405d1ade69d1778c5fe3e7f6b600e',
	validSecret: fromHex('7cd0e075fa7955ba52c02759a6c90dbbfc10e6d40aea8d283e407d88cf538a05'),
};

const EXAMPLE = {
	boot: '00112233445566778899aabbccddeeff',
	mediaServerAd: 'PUT /media-server',
	nonce: '0f0e0d0c0b0a09080706050403020100',
	staleMac: 'f7e19439d5a44ab29eeadc8c696ef1bf41703ff8f2710730f9bfc9a0a1c70e14',
	timeMs: 1234567,
	token: '7c1e5a9b3d8f204617ca0be9352d8f7461a0c3d95e28b7f4016cad3928bf5e7d',
};

const SIGNATURE =
	/^boot=00112233445566778899aabbccddeeff, time=1234567, nonce=([0-9a-f]{32}), body=[0-9a-f]{64}, mac=[0-9a-f]{64}$/;

describe("the CPace draft's vectors", () => {
	it('length prefixes each part as lv_cat does', () => {
		const parts = [
			'1234',
			'5',
			'',
			'678',
		].map((part) => encoder.encode(part));

		expect(toHex(lengthPrefixed(parts))).toBe('043132333401350003363738');
		expect(
			toHex(
				lengthPrefixed([
					new Uint8Array(128),
				]).subarray(0, 2),
			),
		).toBe('8001');
	});

	it('derives the generator', () => {
		const generator = pairingGenerator(DRAFT.code, DRAFT.identities, DRAFT.sessionId);

		expect(toHex(generator.toBytes())).toBe(DRAFT.generator);
	});

	it("derives each side's share", () => {
		expect(
			toHex(pairingShare(DRAFT.initiatorSecret, DRAFT.code, DRAFT.identities, DRAFT.sessionId)),
		).toBe(DRAFT.initiatorShare);
		expect(
			toHex(pairingShare(DRAFT.responderSecret, DRAFT.code, DRAFT.identities, DRAFT.sessionId)),
		).toBe(DRAFT.responderShare);
	});

	it('reaches the shared point from either side', () => {
		const initiator = sharedPoint(DRAFT.initiatorSecret, fromHex(DRAFT.responderShare));
		const responder = sharedPoint(DRAFT.responderSecret, fromHex(DRAFT.initiatorShare));

		expect(initiator && toHex(initiator)).toBe(DRAFT.shared);
		expect(responder && toHex(responder)).toBe(DRAFT.shared);
	});

	it('derives the intermediate session key', () => {
		const sessionKey = intermediateSessionKey(
			DRAFT.sessionId,
			fromHex(DRAFT.shared),
			fromHex(DRAFT.initiatorShare),
			encoder.encode('ADa'),
			fromHex(DRAFT.responderShare),
			encoder.encode('ADb'),
		);

		expect(toHex(sessionKey)).toBe(DRAFT.sessionKey);
	});

	it('multiplies a valid point, and refuses an invalid or identity point', () => {
		const product = sharedPoint(DRAFT.validSecret, DRAFT.validPoint);

		expect(product && toHex(product)).toBe(DRAFT.validProduct);
		expect(sharedPoint(DRAFT.validSecret, DRAFT.invalidPoint)).toBeUndefined();
		expect(sharedPoint(DRAFT.validSecret, new Uint8Array(32))).toBeUndefined();
	});
});

describe('values an independent implementation computes', () => {
	it('derives the confirmations and token', () => {
		const keys = initiatorKeys(
			DRAFT.initiatorSecret,
			DRAFT.sessionId,
			fromHex(DRAFT.initiatorShare),
			fromHex(DRAFT.responderShare),
		);

		expect(keys).toEqual({
			initiatorConfirmation:
				'0c7f3c641168a5349d401ff4edc2279feed5ffa64180847195fb9a272dd84f1d' +
				'c064543549ef09e90c8519ebe6c22dfe741fefa9788291900049e108918ec570',
			responderConfirmation:
				'7689d3d0caf345cedfdd2584cb4a10a965b1d1458435924648ba6b8563d38437' +
				'e12d80d7b497462470457c00490aa48a6fb46999ea81e58045e738a7790b5eda',
			token: '2e4099e1095d654ab34ea11611652f48fb69ab8757434cee1920a101bd0f8524',
		});
	});

	it('computes the request mac', () => {
		const body = createHash('sha256').update('{}').digest();
		const mac = requestMac(
			EXAMPLE.token,
			'PUT',
			'/media-server',
			fromHex(EXAMPLE.boot),
			EXAMPLE.timeMs,
			fromHex(EXAMPLE.nonce),
			body,
		);

		expect(toHex(mac)).toBe('f9528edced718246a6238decfd52d7c3835dfdb856ea9049e6427425ab39b449');
	});

	it('computes the stale refusal mac', () => {
		const mac = staleRefusalMac(
			EXAMPLE.token,
			fromHex(EXAMPLE.boot),
			EXAMPLE.timeMs,
			fromHex(EXAMPLE.nonce),
		);

		expect(toHex(mac)).toBe(EXAMPLE.staleMac);
	});
});

describe('controller crypto', () => {
	it('signs a request in the header form the speaker reads, naming its nonce', () => {
		const signed = controllerCrypto.signRequest(
			EXAMPLE.token,
			'POST',
			'/command',
			'{"command":"play"}',
			EXAMPLE.boot,
			EXAMPLE.timeMs,
		);

		expect(signed.header).toMatch(SIGNATURE);
		expect(signed.header.match(SIGNATURE)?.[1]).toBe(signed.nonce);
	});

	it('refuses to sign a target outside the routes characters', () => {
		expect(() =>
			controllerCrypto.signRequest(EXAMPLE.token, 'GET', '/state#top', '', EXAMPLE.boot, 0),
		).toThrow();
	});

	it('verifies a stale refusal only with the mac the speaker would send', () => {
		expect(
			controllerCrypto.verifyStaleRefusal(
				EXAMPLE.token,
				EXAMPLE.boot,
				EXAMPLE.timeMs,
				EXAMPLE.nonce,
				EXAMPLE.staleMac,
			),
		).toBe(true);
		expect(
			controllerCrypto.verifyStaleRefusal(
				EXAMPLE.token,
				EXAMPLE.boot,
				EXAMPLE.timeMs + 1,
				EXAMPLE.nonce,
				EXAMPLE.staleMac,
			),
		).toBe(false);
	});

	it('unseals what it sealed, and nothing under another ad', () => {
		const plaintext = '{"accessToken":"jellyfin"}';
		const sealed = controllerCrypto.seal(EXAMPLE.token, EXAMPLE.mediaServerAd, plaintext);

		expect(controllerCrypto.unseal(EXAMPLE.token, EXAMPLE.mediaServerAd, sealed)).toBe(plaintext);
		expect(controllerCrypto.unseal(EXAMPLE.token, 'POST /command', sealed)).toBeUndefined();
	});

	it('finishes a started pairing with the keys the speaker derives', () => {
		const started = controllerCrypto.startPairing(
			'19524002',
			'atolla-0123456789abcdef',
			'kitchen',
			'fedcba9876543210',
		);
		const identities = [
			'atolla-0123456789abcdef',
			'kitchen',
			'fedcba9876543210',
		].map((identity) => encoder.encode(identity));
		const sessionId = fromHex(started.sessionId);
		const speakerShare = pairingShare(
			DRAFT.responderSecret,
			encoder.encode('19524002'),
			identities,
			sessionId,
		);

		const phone = controllerCrypto.finishPairing(
			started.secret,
			started.sessionId,
			started.share,
			toHex(speakerShare),
		);
		const speaker = initiatorKeys(
			fromHex(started.secret),
			sessionId,
			fromHex(started.share),
			speakerShare,
		);

		expect(phone).toBeDefined();
		expect(phone).toEqual(speaker);
	});

	it('refuses to finish a pairing on its own share sent back', () => {
		const started = controllerCrypto.startPairing(
			'19524002',
			'atolla-0123456789abcdef',
			'kitchen',
			'fedcba9876543210',
		);

		expect(
			controllerCrypto.finishPairing(
				started.secret,
				started.sessionId,
				started.share,
				started.share,
			),
		).toBeUndefined();
	});
});

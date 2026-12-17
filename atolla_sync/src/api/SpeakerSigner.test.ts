import { describe, expect, it } from 'bun:test';
import type { ControllerCrypto } from './ControllerCrypto';
import { SpeakerSigner } from './SpeakerSigner';

const KITCHEN = 'http://192.168.1.42:45889';
const LOUNGE = 'http://192.168.1.43:45889';
const TOKEN = '7c1e5a9b3d8f204617ca0be9352d8f7461a0c3d95e28b7f4016cad3928bf5e7d';
const UNKNOWN_BOOT = '00000000000000000000000000000000';
const BOOT = '00112233445566778899aabbccddeeff';

interface Signed {
	body: string;
	boot: string;
	method: string;
	target: string;
	timeMs: number;
	token: string;
}

function staleMac(nonce: string, boot: string, timeMs: number): string {
	return `${nonce}:${boot}:${timeMs}`;
}

function harness() {
	const signed: Array<Signed> = [];
	let clock = 1_000;

	const crypto: ControllerCrypto = {
		finishPairing: () => undefined,
		seal: () => '',
		signRequest: (token, method, target, body, boot, timeMs) => {
			signed.push({
				body,
				boot,
				method,
				target,
				timeMs,
				token,
			});

			return {
				header: `signed ${signed.length}`,
				nonce: `nonce-${signed.length}`,
			};
		},
		startPairing: () => ({
			secret: '',
			sessionId: '',
			share: '',
		}),
		unseal: () => undefined,
		verifyStaleRefusal: (_token, boot, timeMs, nonce, mac) => mac === staleMac(nonce, boot, timeMs),
	};

	const signer = new SpeakerSigner(crypto, () => clock);
	const advance = (ms: number) => {
		clock += ms;
	};

	return {
		advance,
		signed,
		signer,
	};
}

describe('SpeakerSigner', () => {
	it("signs a player's first request for an unknown boot at time 0", () => {
		const { signed, signer } = harness();

		signer.sign(KITCHEN, TOKEN, 'POST', '/command', '{"command":"play"}');

		expect(signed).toEqual([
			{
				body: '{"command":"play"}',
				boot: UNKNOWN_BOOT,
				method: 'POST',
				target: '/command',
				timeMs: 0,
				token: TOKEN,
			},
		]);
	});

	it("signs with the player's clock once it adopts a stale refusal, and keeps it running", () => {
		const { advance, signed, signer } = harness();
		const first = signer.sign(KITCHEN, TOKEN, 'GET', '/state', '');

		expect(
			signer.adoptStaleRefusal(
				KITCHEN,
				TOKEN,
				first.nonce,
				BOOT,
				500_000,
				staleMac(first.nonce, BOOT, 500_000),
			),
		).toBe(true);

		advance(250);
		signer.sign(KITCHEN, TOKEN, 'GET', '/state', '');

		expect(signed[1]).toMatchObject({
			boot: BOOT,
			timeMs: 500_250,
		});
	});

	it('keeps a clock for each player', () => {
		const { signed, signer } = harness();
		const first = signer.sign(KITCHEN, TOKEN, 'GET', '/state', '');
		signer.adoptStaleRefusal(
			KITCHEN,
			TOKEN,
			first.nonce,
			BOOT,
			500_000,
			staleMac(first.nonce, BOOT, 500_000),
		);

		signer.sign(LOUNGE, TOKEN, 'GET', '/state', '');

		expect(signed[1]).toMatchObject({
			boot: UNKNOWN_BOOT,
			timeMs: 0,
		});
	});

	it('refuses a stale refusal whose mac it cannot verify, and keeps its clock', () => {
		const { signed, signer } = harness();
		const first = signer.sign(KITCHEN, TOKEN, 'GET', '/state', '');

		expect(signer.adoptStaleRefusal(KITCHEN, TOKEN, first.nonce, BOOT, 500_000, 'forged')).toBe(
			false,
		);

		signer.sign(KITCHEN, TOKEN, 'GET', '/state', '');

		expect(signed[1]).toMatchObject({
			boot: UNKNOWN_BOOT,
			timeMs: 0,
		});
	});
});

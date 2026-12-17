import type { ControllerCrypto, SignedRequest } from './ControllerCrypto';

const UNKNOWN_BOOT = '0'.repeat(32);

interface PlayerClock {
	boot: string;
	offsetMs: number;
}

export class SpeakerSigner {
	private readonly clocks = new Map<string, PlayerClock>();

	constructor(
		private readonly crypto: ControllerCrypto,
		private readonly now: () => number,
	) {}

	adoptStaleRefusal(
		baseUrl: string,
		token: string,
		nonce: string,
		boot: string,
		timeMs: number,
		mac: string,
	): boolean {
		if (!this.crypto.verifyStaleRefusal(token, boot, timeMs, nonce, mac)) {
			return false;
		}

		this.clocks.set(baseUrl, {
			boot,
			offsetMs: timeMs - this.now(),
		});

		return true;
	}

	sign(
		baseUrl: string,
		token: string,
		method: string,
		target: string,
		body: string,
	): SignedRequest {
		const clock = this.clocks.get(baseUrl);
		const boot = clock?.boot ?? UNKNOWN_BOOT;
		const timeMs = clock === undefined ? 0 : Math.max(0, this.now() + clock.offsetMs);

		return this.crypto.signRequest(token, method, target, body, boot, timeMs);
	}
}

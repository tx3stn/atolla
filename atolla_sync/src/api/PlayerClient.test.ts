import { describe, expect, it } from 'bun:test';
import type { ControllerCrypto } from './ControllerCrypto';
import type { MediaServer, PairConfirmRequest, PairRequest } from './generated';
import { ANSWER_NOT_OPENED, PlayerClient, REQUEST_CANCELLED } from './PlayerClient';
import { SpeakerSigner } from './SpeakerSigner';
import type { HttpHeaders, HttpResponse, HttpTransport, PendingRequest } from './Transport';

const BASE_URL = 'http://127.0.0.1:45889';

const UNKNOWN_BOOT = '00000000000000000000000000000000';
const BOOT = '00112233445566778899aabbccddeeff';
const PLAYER_TIME_MS = 500_000;

function staleMac(nonce: string, boot: string, timeMs: number): string {
	return `${nonce}:${boot}:${timeMs}`;
}

function signer(): SpeakerSigner {
	let signed = 0;

	const crypto: ControllerCrypto = {
		finishPairing: () => undefined,
		seal: () => '',
		signRequest: (token, method, target, body, boot, timeMs) => {
			signed += 1;

			return {
				header: `${token} ${method} ${target} ${body} ${boot} ${timeMs}`,
				nonce: `nonce-${signed}`,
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

	return new SpeakerSigner(crypto, () => 1_000);
}

function sealedFor(token: string, ad: string, plaintext: string): string {
	return `${token}|${ad}|${plaintext}`;
}

const sealing: ControllerCrypto = {
	finishPairing: () => undefined,
	seal: sealedFor,
	signRequest: () => {
		throw new Error('the client signs through its signer');
	},
	startPairing: () => ({
		secret: '',
		sessionId: '',
		share: '',
	}),
	unseal: (token, ad, sealed) => {
		const prefix = sealedFor(token, ad, '');

		return sealed.startsWith(prefix) ? sealed.slice(prefix.length) : undefined;
	},
	verifyStaleRefusal: () => false,
};

function staleRefusal(nonce: string, mac = staleMac(nonce, BOOT, PLAYER_TIME_MS)): HttpResponse {
	return answered(401, {
		boot: BOOT,
		code: 'stale_request',
		mac,
		status: 401,
		time: PLAYER_TIME_MS,
		title: 'stale request',
	});
}

const PAIR_REQUEST: PairRequest = {
	controllerId: 'phone-1',
	controllerName: 'pixel 8',
	sessionId: '5a0c3e9f71b24d68a1e7c2b9f4038d56',
	share: 'e2f2ae0a6abc4e71a884a961c500515f58e30b6aa582dd8db6a65945e08d2d76',
};

const PAIR_CONFIRM_REQUEST: PairConfirmRequest = {
	confirmation: 'c'.repeat(128),
	sessionId: '5a0c3e9f71b24d68a1e7c2b9f4038d56',
};

const MEDIA_SERVER: MediaServer = {
	accessToken: '3d9f0c1b7a5e4826', // mobsf-ignore: js_hardcoded_secret
	baseUrl: 'http://jellyfin.local:8096',
	deviceId: 'atolla-4f3c9a1de8b27065-8b1f2c3d4e5f6071',
	serverId: '7e0a5b9c2d4f8613',
	userId: '8b1f2c3d4e5f6071',
};

interface TransportCall {
	body?: string;
	headers?: HttpHeaders;
	method: 'GET' | 'POST' | 'PUT';
	url: string;
}

function answered(statusCode: number, json: unknown, headers: HttpHeaders = {}): HttpResponse {
	return {
		body: new TextEncoder().encode(JSON.stringify(json)),
		headers,
		statusCode,
	};
}

function createTransport(responses: Array<HttpResponse>) {
	const calls: Array<TransportCall> = [];

	function settle(): PendingRequest<HttpResponse> {
		const queued = responses.shift();
		if (queued === undefined) {
			throw new Error('no queued response');
		}

		return Promise.resolve(queued);
	}

	const transport: HttpTransport = {
		get: (url, headers) => {
			calls.push({
				headers,
				method: 'GET',
				url,
			});

			return settle();
		},
		post: (url, body, headers) => {
			calls.push({
				body: body === undefined ? undefined : new TextDecoder().decode(body),
				headers,
				method: 'POST',
				url,
			});

			return settle();
		},
		put: (url, body, headers) => {
			calls.push({
				body: body === undefined ? undefined : new TextDecoder().decode(body),
				headers,
				method: 'PUT',
				url,
			});

			return settle();
		},
	};

	return {
		calls,
		transport,
	};
}

// a request that never answers, so cancel is the only thing that can settle it
function createSilentTransport(onCancel?: () => void) {
	const cancels: Array<string> = [];
	const request: PendingRequest<HttpResponse> = Object.assign(new Promise<HttpResponse>(() => {}), {
		cancel: () => {
			cancels.push('cancelled');
			onCancel?.();
		},
	});
	const transport: HttpTransport = {
		get: () => request,
		post: () => request,
		put: () => request,
	};

	return {
		cancels,
		transport,
	};
}

describe('PlayerClient', () => {
	it('gets /hello from the base url', async () => {
		const { calls, transport } = createTransport([
			answered(200, {}),
		]);

		await new PlayerClient(BASE_URL, transport, signer(), sealing).hello();

		expect(calls).toEqual([
			{
				headers: undefined,
				method: 'GET',
				url: `${BASE_URL}/hello`,
			},
		]);
	});

	it('starts pairing by posting to /pair as json bytes, unsigned', async () => {
		const { calls, transport } = createTransport([
			answered(200, {}),
		]);

		await new PlayerClient(BASE_URL, transport, signer(), sealing).pairStart(PAIR_REQUEST);

		expect(calls).toEqual([
			{
				body: JSON.stringify(PAIR_REQUEST),
				headers: {
					'Content-Type': 'application/json',
				},
				method: 'POST',
				url: `${BASE_URL}/pair`,
			},
		]);
	});

	it('confirms pairing by posting to /pair/confirm as json bytes, unsigned', async () => {
		const { calls, transport } = createTransport([
			answered(200, {}),
		]);

		await new PlayerClient(BASE_URL, transport, signer(), sealing).pairConfirm(
			PAIR_CONFIRM_REQUEST,
		);

		expect(calls).toEqual([
			{
				body: JSON.stringify(PAIR_CONFIRM_REQUEST),
				headers: {
					'Content-Type': 'application/json',
				},
				method: 'POST',
				url: `${BASE_URL}/pair/confirm`,
			},
		]);
	});

	it('puts the cache window to /media as json bytes, signed with the controller token', async () => {
		const { calls, transport } = createTransport([
			answered(200, {
				held: [],
			}),
		]);
		const body = JSON.stringify({
			trackIds: [
				'track-1',
			],
		});

		await new PlayerClient(BASE_URL, transport, signer(), sealing).media('tok', {
			trackIds: [
				'track-1',
			],
		});

		expect(calls).toEqual([
			{
				body,
				headers: {
					'Atolla-Signature': `tok PUT /media ${body} ${UNKNOWN_BOOT} 0`,
					'Content-Type': 'application/json',
				},
				method: 'PUT',
				url: `${BASE_URL}/media`,
			},
		]);
	});

	it('posts a command to /command sealed for that route, then signed', async () => {
		const { calls, transport } = createTransport([
			answered(202, {
				version: 412,
			}),
		]);
		const body = JSON.stringify({
			sealed: sealedFor(
				'tok',
				'POST /command',
				JSON.stringify({
					command: 'pause',
				}),
			),
		});

		await new PlayerClient(BASE_URL, transport, signer(), sealing).command('tok', {
			command: 'pause',
		});

		expect(calls).toEqual([
			{
				body,
				headers: {
					'Atolla-Signature': `tok POST /command ${body} ${UNKNOWN_BOOT} 0`,
					'Content-Type': 'application/json',
				},
				method: 'POST',
				url: `${BASE_URL}/command`,
			},
		]);
	});

	it('puts the credential to /media-server sealed for that route, then signed', async () => {
		const { calls, transport } = createTransport([
			answered(200, {
				version: 413,
			}),
		]);
		const body = JSON.stringify({
			sealed: sealedFor('tok', 'PUT /media-server', JSON.stringify(MEDIA_SERVER)),
		});

		await new PlayerClient(BASE_URL, transport, signer(), sealing).mediaServer('tok', MEDIA_SERVER);

		expect(calls).toEqual([
			{
				body,
				headers: {
					'Atolla-Signature': `tok PUT /media-server ${body} ${UNKNOWN_BOOT} 0`,
					'Content-Type': 'application/json',
				},
				method: 'PUT',
				url: `${BASE_URL}/media-server`,
			},
		]);
	});

	it('puts an empty body to /driver, signed with the controller token', async () => {
		const { calls, transport } = createTransport([
			answered(204, undefined),
		]);

		await new PlayerClient(BASE_URL, transport, signer(), sealing).driver('tok');

		expect(calls).toEqual([
			{
				body: '',
				headers: {
					'Atolla-Signature': `tok PUT /driver  ${UNKNOWN_BOOT} 0`,
				},
				method: 'PUT',
				url: `${BASE_URL}/driver`,
			},
		]);
	});

	it('signs a get over an empty body, with its query as part of the target', async () => {
		const { calls, transport } = createTransport([
			answered(304, undefined),
		]);

		await new PlayerClient(BASE_URL, transport, signer(), sealing).state('tok', 5);

		expect(calls).toEqual([
			{
				headers: {
					'Atolla-Signature': `tok GET /state?since=5  ${UNKNOWN_BOOT} 0`,
				},
				method: 'GET',
				url: `${BASE_URL}/state?since=5`,
			},
		]);
	});

	it("retries once with the player's clock after a stale refusal it can verify", async () => {
		const { calls, transport } = createTransport([
			staleRefusal('nonce-1'),
			answered(200, {}),
		]);

		const answer = await new PlayerClient(BASE_URL, transport, signer(), sealing).state('tok');

		expect(answer.status).toBe(200);
		expect(calls.map((call) => call.headers?.['Atolla-Signature'])).toEqual([
			`tok GET /state  ${UNKNOWN_BOOT} 0`,
			`tok GET /state  ${BOOT} ${PLAYER_TIME_MS}`,
		]);
	});

	it('opens the stream key answer sealed for the request that asked', async () => {
		const { transport } = createTransport([
			answered(200, {
				sealed: sealedFor('tok', 'GET /stream-key nonce-1', '{"key":"k1"}'),
			}),
		]);

		const answer = await new PlayerClient(BASE_URL, transport, signer(), sealing).streamKey('tok');

		expect(answer).toMatchObject({
			json: {
				key: 'k1',
			},
			status: 200,
		});
	});

	it('opens the stream key answer with the retried request after a stale refusal', async () => {
		const { transport } = createTransport([
			staleRefusal('nonce-1'),
			answered(200, {
				sealed: sealedFor('tok', 'GET /stream-key nonce-2', '{"key":"k1"}'),
			}),
		]);

		const answer = await new PlayerClient(BASE_URL, transport, signer(), sealing).streamKey('tok');

		expect(answer.json).toEqual({
			key: 'k1',
		});
	});

	it('rejects a stream key answer sealed for another request', async () => {
		const { transport } = createTransport([
			answered(200, {
				sealed: sealedFor('tok', 'GET /stream-key nonce-9', '{"key":"k1"}'),
			}),
		]);

		await expect(
			new PlayerClient(BASE_URL, transport, signer(), sealing).streamKey('tok'),
		).rejects.toThrow(ANSWER_NOT_OPENED);
	});

	it('answers with a stale refusal it cannot verify, without retrying', async () => {
		const { calls, transport } = createTransport([
			staleRefusal('nonce-1', 'forged'),
		]);

		const answer = await new PlayerClient(BASE_URL, transport, signer(), sealing).streamKey('tok');

		expect(answer.status).toBe(401);
		expect(calls).toHaveLength(1);
	});

	it('answers with a replayed request refusal, without retrying', async () => {
		const { calls, transport } = createTransport([
			answered(401, {
				code: 'replayed_request',
				status: 401,
				title: 'replayed request',
			}),
		]);

		const answer = await new PlayerClient(BASE_URL, transport, signer(), sealing).streamKey('tok');

		expect(answer.status).toBe(401);
		expect(calls).toHaveLength(1);
	});

	it('retries a stale refusal only once', async () => {
		const { calls, transport } = createTransport([
			staleRefusal('nonce-1'),
			staleRefusal('nonce-2'),
		]);

		const answer = await new PlayerClient(BASE_URL, transport, signer(), sealing).streamKey('tok');

		expect(answer.status).toBe(401);
		expect(calls).toHaveLength(2);
	});

	it('trims a trailing slash from the base url', async () => {
		const { calls, transport } = createTransport([
			answered(200, {}),
		]);

		await new PlayerClient(`${BASE_URL}/`, transport, signer(), sealing).hello();

		expect(calls[0]?.url).toBe(`${BASE_URL}/hello`);
	});

	it('sends the api version header when the client was given one', async () => {
		const { calls, transport } = createTransport([
			answered(200, {}),
		]);

		await new PlayerClient(BASE_URL, transport, signer(), sealing, 1).pairStart(PAIR_REQUEST);

		expect(calls[0]?.headers?.['Atolla-API-Version']).toBe('1');
	});

	it('sends no api version header by default', async () => {
		const { calls, transport } = createTransport([
			answered(200, {}),
		]);

		await new PlayerClient(BASE_URL, transport, signer(), sealing).pairStart(PAIR_REQUEST);

		expect(calls[0]?.headers?.['Atolla-API-Version']).toBeUndefined();
	});

	it('passes the status, headers and body through without classifying them', async () => {
		const cargo = {
			anything: [
				'at',
				'all',
			],
		};
		const { transport } = createTransport([
			answered(418, cargo, {
				'x-kept': 'yes',
			}),
		]);

		const answer = await new PlayerClient(BASE_URL, transport, signer(), sealing).hello();

		expect(answer.status).toBe(418);
		expect(answer.headers).toEqual({
			'x-kept': 'yes',
		});
		// Cast because the point is a body outside the declared union: `json` is what the daemon
		// sent, not something the client has checked.
		expect(answer.json as unknown).toEqual(cargo);
	});

	it('rejects when the body is not json', async () => {
		const { transport } = createTransport([
			{
				body: new TextEncoder().encode('<html>'),
				headers: {},
				statusCode: 200,
			},
		]);

		const request = new PlayerClient(BASE_URL, transport, signer(), sealing).hello();

		await expect(request).rejects.toThrow();
	});
});

describe('PlayerClient cancellation', () => {
	it('forwards cancel to the in-flight request', () => {
		const { cancels, transport } = createSilentTransport();

		const request = new PlayerClient(BASE_URL, transport, signer(), sealing).hello();
		request.cancel?.();

		expect(cancels).toEqual([
			'cancelled',
		]);
	});

	it('settles its own promise when cancelled rather than hanging', async () => {
		const { transport } = createSilentTransport();

		const request = new PlayerClient(BASE_URL, transport, signer(), sealing).hello();
		request.cancel?.();

		await expect(request).rejects.toThrow(REQUEST_CANCELLED);
	});

	it('settles when cancelled even if the in-flight cancel throws', async () => {
		const { transport } = createSilentTransport(() => {
			throw new Error('cancel failed');
		});

		const request = new PlayerClient(BASE_URL, transport, signer(), sealing).hello();
		expect(() => request.cancel?.()).toThrow('cancel failed');

		await expect(request).rejects.toThrow(REQUEST_CANCELLED);
	});

	it('sends no retry once cancelled, even when the answer is a stale refusal', async () => {
		const urls: Array<string> = [];
		let answer: (response: HttpResponse) => void = () => {};
		const unused = (): PendingRequest<HttpResponse> => {
			throw new Error('not sent by this test');
		};
		const transport: HttpTransport = {
			get: (url) => {
				urls.push(url);

				return Object.assign(
					new Promise<HttpResponse>((resolve) => {
						answer = resolve;
					}),
					{
						cancel: () => {},
					},
				);
			},
			post: unused,
			put: unused,
		};

		const request = new PlayerClient(BASE_URL, transport, signer(), sealing).streamKey('tok');
		request.cancel?.();
		answer(staleRefusal('nonce-1'));

		await expect(request).rejects.toThrow(REQUEST_CANCELLED);
		await Promise.resolve();
		expect(urls).toHaveLength(1);
	});

	it('returns a real promise so callers keep catch and finally', () => {
		const { transport } = createSilentTransport();

		const request = new PlayerClient(BASE_URL, transport, signer(), sealing).hello();
		request.cancel?.();

		expect(request).toBeInstanceOf(Promise);
	});
});

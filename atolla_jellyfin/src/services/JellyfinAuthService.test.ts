import { describe, expect, it } from 'bun:test';
import type { AuthSession } from 'atolla_core/src/models/Auth';
import { AuthErrors } from 'atolla_core/src/services/AuthErrors';
import type { IHTTPClient } from 'valdi_http/src/IHTTPClient';
import { JellyfinAuthErrors } from './AuthErrors';
import { JellyfinAuthService, normalizeServerUrl } from './JellyfinAuthService';

interface MockHTTPResponse {
	body?: Uint8Array;
	headers: Record<string, string>;
	statusCode: number;
}

function jsonResponse(statusCode: number, body?: unknown): MockHTTPResponse {
	return {
		body: body === undefined ? undefined : new TextEncoder().encode(JSON.stringify(body)),
		headers: {},
		statusCode,
	};
}

function createHTTPClient(responses: Array<MockHTTPResponse | Error>) {
	const calls: Array<{
		body?: ArrayBuffer | Uint8Array;
		headers?: Record<string, string>;
		method: 'GET' | 'POST';
		pathOrUrl: string;
	}> = [];

	const nextResponse = (): Promise<MockHTTPResponse> => {
		const next = responses.shift();
		if (!next) throw new Error('no queued response');
		if (next instanceof Error) return Promise.reject(next);
		return Promise.resolve(next);
	};

	const client = {
		get: (pathOrUrl: string, headers?: Record<string, string>) => {
			calls.push({
				headers,
				method: 'GET',
				pathOrUrl,
			});
			return nextResponse();
		},
		post: (
			pathOrUrl: string,
			body?: ArrayBuffer | Uint8Array,
			headers?: Record<string, string>,
		) => {
			calls.push({
				body,
				headers,
				method: 'POST',
				pathOrUrl,
			});
			return nextResponse();
		},
	};

	return {
		calls,
		client: client as unknown as IHTTPClient,
	};
}

// a client whose every request behaves the same way, for polling / failure tests that
// don't queue a fixed sequence of responses
function stubClient(impl: {
	get?: () => Promise<MockHTTPResponse>;
	post?: () => Promise<MockHTTPResponse>;
}): IHTTPClient {
	return {
		get: impl.get ?? (() => Promise.reject(new Error('unexpected get'))),
		post: impl.post ?? (() => Promise.reject(new Error('unexpected post'))),
	} as unknown as IHTTPClient;
}

// hands back the scheduled deadline so a test can fire it synchronously instead of waiting 10s,
// and records clears so we can assert a settled request doesn't leave its timer running
function manualTimer() {
	const state = {
		cleared: 0,
		fire: () => {},
		scheduled: 0,
	};
	const timer = (callback: () => void, _ms: number) => {
		state.scheduled += 1;
		state.fire = callback;

		return () => {
			state.cleared += 1;
		};
	};

	return {
		state,
		timer,
	};
}

// a request that never settles, so only the deadline can resolve it. optionally reports cancelation.
function neverSettles(onCancel?: () => void) {
	const promise = new Promise<never>(() => {}) as Promise<never> & {
		cancel?: () => void;
	};
	promise.cancel = () => onCancel?.();

	return promise;
}

function createStore() {
	return {
		clearSession: () => Promise.resolve(),
		expireSession: () => Promise.resolve(),
		loadRememberedServerUrl: () => Promise.resolve(''),
		loadSession: () => Promise.resolve(null),
		loadSessionExpired: () => Promise.resolve(false),
		rememberServerUrl: () => Promise.resolve(),
		saveSession: () => Promise.resolve(),
	};
}

function makeService(options: Partial<ConstructorParameters<typeof JellyfinAuthService>[0]> = {}) {
	return new JellyfinAuthService({
		client: createHTTPClient([]).client,
		store: createStore(),
		...options,
	});
}

const validSession = {
	accessToken: 'token-1',
	serverId: 'server-1',
	serverName: 'Demo Server',
	serverUrl: 'https://demo.jellyfin.local',
	userId: 'user-1',
};

describe('normalizeServerUrl', () => {
	it('adds https:// when no scheme is present', () => {
		expect(normalizeServerUrl('demo.jellyfin.local')).toBe('https://demo.jellyfin.local');
	});

	it('preserves explicit http://', () => {
		expect(normalizeServerUrl('http://demo.jellyfin.local')).toBe('http://demo.jellyfin.local');
	});

	it('strips trailing slashes', () => {
		expect(normalizeServerUrl('https://demo.jellyfin.local///')).toBe(
			'https://demo.jellyfin.local',
		);
	});
});

describe('client identity', () => {
	function quickConnectClient() {
		return createHTTPClient([
			jsonResponse(200, true),
			jsonResponse(200, {
				Code: 'X',
				Secret: 'Y',
			}),
		]);
	}

	it('identifies itself with the configured device id and name', async () => {
		const { calls, client } = quickConnectClient();

		await makeService({
			client,
			clientDeviceId: 'atolla-9f3a1c',
			clientDeviceName: 'Pixel 9 Pro',
		}).startQuickConnect();

		expect(calls[0].headers?.Authorization).toContain('DeviceId="atolla-9f3a1c"');
		expect(calls[0].headers?.Authorization).toContain('Device="Pixel 9 Pro"');
	});

	it('setClientDeviceId updates the id used in subsequent requests', async () => {
		const { calls, client } = quickConnectClient();
		const service = makeService({
			client,
		});

		service.setClientDeviceId('updated-device');
		await service.startQuickConnect();

		expect(calls[0].headers?.Authorization).toContain('DeviceId="updated-device"');
	});

	it('setClientDeviceName updates the name used in subsequent requests', async () => {
		const { calls, client } = quickConnectClient();
		const service = makeService({
			client,
		});

		service.setClientDeviceName('iPad Pro');
		await service.startQuickConnect();

		expect(calls[0].headers?.Authorization).toContain('Device="iPad Pro"');
	});

	it('carries the token in the authorization header on an authenticated call', async () => {
		const { calls, client } = createHTTPClient([
			jsonResponse(200, {
				Id: 'user-1',
			}),
		]);

		await makeService({
			client,
		}).validateSession(validSession);

		expect(calls[0].pathOrUrl).toContain('/Users/Me');
		expect(calls[0].headers?.Authorization).toContain('Token="token-1"');
	});
});

describe('loadSession', () => {
	const serviceWithStored = (stored: AuthSession | null) =>
		new JellyfinAuthService({
			client: createHTTPClient([]).client,
			store: {
				...createStore(),
				loadSession: () => Promise.resolve(stored),
			},
		});

	it('returns the session when all identity fields are non-empty strings', async () => {
		expect(await serviceWithStored(validSession).loadSession()).toEqual(validSession);
	});

	it('returns null when the persisted session is null', async () => {
		expect(await serviceWithStored(null).loadSession()).toBeNull();
	});

	it('returns null for a partial/legacy session missing the access token', async () => {
		const partial = {
			serverId: 's',
			serverUrl: 'https://x',
			userId: 'u',
		} as unknown as AuthSession;
		expect(await serviceWithStored(partial).loadSession()).toBeNull();
	});

	it('returns null when an identity field is an empty string', async () => {
		expect(
			await serviceWithStored({
				...validSession,
				accessToken: '',
			}).loadSession(),
		).toBeNull();
	});
});

describe('saveSession', () => {
	it('throws CONNECTION_ERROR when required fields are missing', async () => {
		const service = makeService();
		// biome-ignore lint/suspicious/noExplicitAny: intentional bad input for test
		await expect(service.saveSession({} as any)).rejects.toBe(AuthErrors.CONNECTION_ERROR);
	});

	it('delegates to store for a valid session', async () => {
		let saved: unknown = null;
		const store = {
			...createStore(),
			saveSession: (s: unknown) => {
				saved = s;
				return Promise.resolve();
			},
		};
		await new JellyfinAuthService({
			client: createHTTPClient([]).client,
			store,
		}).saveSession(validSession);
		expect(saved).toEqual(validSession);
	});
});

describe('startQuickConnect', () => {
	it('throws QUICK_CONNECT_NOT_AVAILABLE when initiate returns 401', async () => {
		const { client } = createHTTPClient([
			jsonResponse(200, true),
			jsonResponse(401, {}),
		]);
		await expect(
			makeService({
				client,
			}).startQuickConnect(),
		).rejects.toBe(JellyfinAuthErrors.QUICK_CONNECT_NOT_AVAILABLE);
	});

	it('throws SERVER_UNREACHABLE when the enabled check cannot reach the server', async () => {
		const { client } = createHTTPClient([
			new Error('server unreachable'),
		]);
		await expect(
			makeService({
				client,
			}).startQuickConnect(),
		).rejects.toHaveProperty('err', AuthErrors.SERVER_UNREACHABLE.err);
	});

	it('throws SERVER_UNREACHABLE on network failure during initiate', async () => {
		const { client } = createHTTPClient([
			jsonResponse(200, true),
			new Error('ECONNREFUSED'),
		]);
		await expect(
			makeService({
				client,
			}).startQuickConnect(),
		).rejects.toHaveProperty('err', AuthErrors.SERVER_UNREACHABLE.err);
	});

	it('throws CONNECTION_ERROR when response is missing Code', async () => {
		const { client } = createHTTPClient([
			jsonResponse(200, true),
			jsonResponse(200, {
				Secret: 'secret-only',
			}),
		]);
		await expect(
			makeService({
				client,
			}).startQuickConnect(),
		).rejects.toHaveProperty('err', AuthErrors.CONNECTION_ERROR.err);
	});

	it('throws CONNECTION_ERROR when response body is empty', async () => {
		const { client } = createHTTPClient([
			jsonResponse(200, true),
			jsonResponse(200),
		]);
		await expect(
			makeService({
				client,
			}).startQuickConnect(),
		).rejects.toHaveProperty('err', AuthErrors.CONNECTION_ERROR.err);
	});
});

describe('request deadline', () => {
	it('rejects with SERVER_UNREACHABLE when the request outlives the deadline', async () => {
		const { state, timer } = manualTimer();
		const service = makeService({
			client: stubClient({
				get: () => neverSettles(),
			}),
			timer,
		});

		const pending = service.startQuickConnect();
		state.fire();

		await expect(pending).rejects.toHaveProperty('err', AuthErrors.SERVER_UNREACHABLE.err);
	});

	it('cancels the in-flight request when the deadline fires', async () => {
		let canceled = 0;
		const { state, timer } = manualTimer();
		const service = makeService({
			client: stubClient({
				get: () => neverSettles(() => (canceled += 1)),
			}),
			timer,
		});

		const pending = service.startQuickConnect();
		state.fire();

		await expect(pending).rejects.toHaveProperty('err', AuthErrors.SERVER_UNREACHABLE.err);
		expect(canceled).toBe(1);
	});

	it('rejects with the timeout even when the teardown cancel throws', async () => {
		const { state, timer } = manualTimer();
		const service = makeService({
			client: stubClient({
				get: () =>
					neverSettles(() => {
						throw new TypeError('cancel failed');
					}),
			}),
			timer,
		});

		const pending = service.startQuickConnect();
		expect(() => state.fire()).toThrow('cancel failed');

		await expect(pending).rejects.toHaveProperty('err', AuthErrors.SERVER_UNREACHABLE.err);
	});

	it('clears the deadline when the request settles normally', async () => {
		const { state, timer } = manualTimer();
		const { client } = createHTTPClient([
			jsonResponse(200, true),
			jsonResponse(200, {
				Code: 'X',
				Secret: 'Y',
			}),
		]);

		await makeService({
			client,
			timer,
		}).startQuickConnect();

		expect(state.scheduled).toBe(2);
		expect(state.cleared).toBe(2);
	});

	it('ignores a response that lands after the deadline already rejected', async () => {
		const { state, timer } = manualTimer();
		let release: (value: MockHTTPResponse) => void = () => {};
		const service = makeService({
			client: stubClient({
				get: () => new Promise<MockHTTPResponse>((r) => (release = r)),
			}),
			timer,
		});

		const pending = service.startQuickConnect();
		state.fire();
		release(jsonResponse(200, true));

		await expect(pending).rejects.toHaveProperty('err', AuthErrors.SERVER_UNREACHABLE.err);
	});

	it('applies the deadline per poll without consuming the approval budget', async () => {
		const { state, timer } = manualTimer();
		let nowMs = 0;
		const service = makeService({
			client: stubClient({
				get: () => neverSettles(),
			}),
			now: () => nowMs,
			sleep: (ms: number) => {
				nowMs += ms;
				return Promise.resolve();
			},
			timer,
		});

		const pending = service.waitForQuickConnectApproval('secret', 60_000, 2_000);
		state.fire();

		await expect(pending).rejects.toHaveProperty('err', AuthErrors.SERVER_UNREACHABLE.err);
		// the first poll failed the deadline; the 60s budget was never spent looping
		expect(nowMs).toBe(0);
	});
});

describe('startQuickConnect server classification', () => {
	it('reports NOT_A_JELLYFIN_SERVER when the host answers with a non-success status', async () => {
		const { client } = createHTTPClient([
			jsonResponse(404, {}),
		]);
		await expect(
			makeService({
				client,
			}).startQuickConnect(),
		).rejects.toBe(JellyfinAuthErrors.NOT_A_JELLYFIN_SERVER);
	});

	it('reports NOT_A_JELLYFIN_SERVER when the host answers 200 with an html body', async () => {
		const { client } = createHTTPClient([
			{
				body: new TextEncoder().encode('<html><body>router admin</body></html>'),
				headers: {},
				statusCode: 200,
			},
		]);
		await expect(
			makeService({
				client,
			}).startQuickConnect(),
		).rejects.toBe(JellyfinAuthErrors.NOT_A_JELLYFIN_SERVER);
	});

	it('reports NOT_A_JELLYFIN_SERVER when the body is valid json but not a boolean', async () => {
		const { client } = createHTTPClient([
			jsonResponse(200, {
				Items: [],
			}),
		]);
		await expect(
			makeService({
				client,
			}).startQuickConnect(),
		).rejects.toBe(JellyfinAuthErrors.NOT_A_JELLYFIN_SERVER);
	});

	// only a real jellyfin that says "no" earns the message pointing at the jellyfin dashboard
	it('reports QUICK_CONNECT_NOT_AVAILABLE when jellyfin returns enabled:false', async () => {
		const { client } = createHTTPClient([
			jsonResponse(200, false),
		]);
		await expect(
			makeService({
				client,
			}).startQuickConnect(),
		).rejects.toBe(JellyfinAuthErrors.QUICK_CONNECT_NOT_AVAILABLE);
	});
});

describe('waitForQuickConnectApproval', () => {
	it('mock: throws QUICK_CONNECT_TIMED_OUT when timeoutMs is less than mock delay', async () => {
		const sleepCalls: Array<number> = [];
		const service = makeService({
			isMockMode: true,
			mockApprovalDelayMs: 5_000,
			sleep: (ms: number) => {
				sleepCalls.push(ms);
				return Promise.resolve();
			},
		});
		await expect(service.waitForQuickConnectApproval('secret', 3_000)).rejects.toBe(
			JellyfinAuthErrors.QUICK_CONNECT_TIMED_OUT,
		);
		expect(sleepCalls).toEqual([
			3_000,
		]);
	});

	it('real: throws QUICK_CONNECT_TIMED_OUT after all polls fail to authenticate', async () => {
		const client = stubClient({
			get: () =>
				Promise.resolve(
					jsonResponse(200, {
						Authenticated: false,
					}),
				),
		});
		let nowMs = 0;
		const service = makeService({
			client,
			now: () => nowMs,
			sleep: (ms: number) => {
				nowMs += ms;
				return Promise.resolve();
			},
		});
		await expect(service.waitForQuickConnectApproval('secret', 2_000, 1_000)).rejects.toBe(
			JellyfinAuthErrors.QUICK_CONNECT_TIMED_OUT,
		);
	});

	it('real: stops polling as soon as isCancelled flips', async () => {
		let polls = 0;
		let cancelled = false;
		const client = stubClient({
			get: () => {
				polls += 1;
				cancelled = polls >= 2;
				return Promise.resolve(
					jsonResponse(200, {
						Authenticated: false,
					}),
				);
			},
		});
		let nowMs = 0;
		const service = makeService({
			client,
			now: () => nowMs,
			sleep: (ms: number) => {
				nowMs += ms;
				return Promise.resolve();
			},
		});

		await service.waitForQuickConnectApproval('secret', 60_000, 2_000, {
			isCancelled: () => cancelled,
		});

		// the second poll set the flag; the loop must not issue a third
		expect(polls).toBe(2);
	});

	// cancel is not a failure — the caller distinguishes it from approval by its own state
	it('real: resolves rather than timing out when canceled before the budget expires', async () => {
		const client = stubClient({
			get: () =>
				Promise.resolve(
					jsonResponse(200, {
						Authenticated: false,
					}),
				),
		});
		const service = makeService({
			client,
			now: () => 0,
			sleep: () => Promise.resolve(),
		});

		await expect(
			service.waitForQuickConnectApproval('secret', 60_000, 2_000, {
				isCancelled: () => true,
			}),
		).resolves.toBeUndefined();
	});

	it('real: throws SERVER_UNREACHABLE on network failure during poll', async () => {
		const client = stubClient({
			get: () => Promise.reject(new Error('network down')),
		});
		const service = makeService({
			client,
			now: () => 0,
			sleep: () => Promise.resolve(),
		});
		await expect(
			service.waitForQuickConnectApproval('secret', 10_000, 1_000),
		).rejects.toHaveProperty('err', AuthErrors.SERVER_UNREACHABLE.err);
	});
});

describe('authenticateWithQuickConnect', () => {
	it('throws CONNECTION_ERROR on non-success HTTP status', async () => {
		const { client } = createHTTPClient([
			jsonResponse(401, {}),
		]);
		await expect(
			makeService({
				client,
			}).authenticateWithQuickConnect('https://demo.jellyfin.local', 'secret'),
		).rejects.toHaveProperty('err', AuthErrors.CONNECTION_ERROR.err);
	});

	it('throws CONNECTION_ERROR when AccessToken is missing from response', async () => {
		const { client } = createHTTPClient([
			jsonResponse(200, {
				ServerId: 's1',
				User: {
					Id: 'u1',
				},
			}),
		]);
		await expect(
			makeService({
				client,
			}).authenticateWithQuickConnect('https://demo.jellyfin.local', 'secret'),
		).rejects.toHaveProperty('err', AuthErrors.CONNECTION_ERROR.err);
	});

	it('throws CONNECTION_ERROR when User.Id is missing from response', async () => {
		const { client } = createHTTPClient([
			jsonResponse(200, {
				AccessToken: 'tok',
				ServerId: 's1',
				User: {},
			}),
		]);
		await expect(
			makeService({
				client,
			}).authenticateWithQuickConnect('https://demo.jellyfin.local', 'secret'),
		).rejects.toHaveProperty('err', AuthErrors.CONNECTION_ERROR.err);
	});

	it('returns a session including the server name from /System/Info/Public', async () => {
		const { calls, client } = createHTTPClient([
			jsonResponse(200, {
				AccessToken: 'tok',
				ServerId: 's1',
				User: {
					Id: 'u1',
				},
			}),
			jsonResponse(200, {
				ServerName: 'Living Room Server',
			}),
		]);
		const session = await makeService({
			client,
		}).authenticateWithQuickConnect('https://demo.jellyfin.local', 'secret');
		expect(session).toEqual({
			accessToken: 'tok',
			serverId: 's1',
			serverName: 'Living Room Server',
			serverUrl: 'https://demo.jellyfin.local',
			userId: 'u1',
		});
		expect(calls[1].pathOrUrl).toBe('/System/Info/Public');
	});

	it('still authenticates with an empty server name when the info fetch fails', async () => {
		const { client } = createHTTPClient([
			jsonResponse(200, {
				AccessToken: 'tok',
				ServerId: 's1',
				User: {
					Id: 'u1',
				},
			}),
			new Error('network down'),
		]);
		const session = await makeService({
			client,
		}).authenticateWithQuickConnect('https://demo.jellyfin.local', 'secret');
		expect(session.serverName).toBe('');
		expect(session.accessToken).toBe('tok');
	});
});

describe('mintDeviceToken', () => {
	const kitchen = {
		client: 'atolla-headless',
		deviceId: 'atolla-0123456789abcdef-user-1',
		deviceName: 'Kitchen',
	};

	function minted() {
		return createHTTPClient([
			jsonResponse(200, {
				Code: 'ABC123',
				Secret: 'secret-1',
			}),
			jsonResponse(200, true),
			jsonResponse(200, {
				AccessToken: 'kitchen-token',
				ServerId: 's1',
				User: {
					Id: 'user-1',
				},
			}),
		]);
	}

	function service(client: IHTTPClient) {
		return makeService({
			client,
			clientDeviceId: 'phone-1',
			clientDeviceName: 'Pixel 9',
		});
	}

	it('initiates under the speaker identity, with no token of its own', async () => {
		const { calls, client } = minted();

		await service(client).mintDeviceToken(kitchen, validSession);

		expect(calls[0].pathOrUrl).toBe('/QuickConnect/Initiate');
		expect(calls[0].headers?.Authorization).toContain('Client="atolla-headless"');
		expect(calls[0].headers?.Authorization).toContain('Device="Kitchen"');
		expect(calls[0].headers?.Authorization).toContain('DeviceId="atolla-0123456789abcdef-user-1"');
		expect(calls[0].headers?.Authorization).not.toContain('Token=');
	});

	it('authorizes the code as the signed-in user, under the phone identity', async () => {
		const { calls, client } = minted();

		await service(client).mintDeviceToken(kitchen, validSession);

		expect(calls[1].pathOrUrl).toBe('/QuickConnect/Authorize?code=ABC123&userId=user-1');
		expect(calls[1].headers?.Authorization).toContain('Token="token-1"');
		expect(calls[1].headers?.Authorization).toContain('DeviceId="phone-1"');
	});

	it('redeems the secret under the speaker identity', async () => {
		const { calls, client } = minted();

		await service(client).mintDeviceToken(kitchen, validSession);

		expect(calls[2].pathOrUrl).toBe('/Users/AuthenticateWithQuickConnect');
		expect(calls[2].headers?.Authorization).toContain('Device="Kitchen"');
	});

	it('returns the token the server minted for the speaker', async () => {
		const { client } = minted();

		expect(await service(client).mintDeviceToken(kitchen, validSession)).toEqual({
			accessToken: 'kitchen-token',
			serverId: 's1',
			userId: 'user-1',
		});
	});

	it('reads a refused initiate as quick connect being switched off', async () => {
		const { client } = createHTTPClient([
			jsonResponse(401, {}),
		]);

		await expect(service(client).mintDeviceToken(kitchen, validSession)).rejects.toHaveProperty(
			'err',
			JellyfinAuthErrors.QUICK_CONNECT_NOT_AVAILABLE.err,
		);
	});

	it('reports our own dead session when the authorize leg is rejected', async () => {
		const { client } = createHTTPClient([
			jsonResponse(200, {
				Code: 'ABC123',
				Secret: 'secret-1',
			}),
			jsonResponse(401, {}),
		]);

		await expect(service(client).mintDeviceToken(kitchen, validSession)).rejects.toHaveProperty(
			'err',
			AuthErrors.SESSION_EXPIRED.err,
		);
	});

	it('refuses when the server declines to authorize the code', async () => {
		const { client } = createHTTPClient([
			jsonResponse(200, {
				Code: 'ABC123',
				Secret: 'secret-1',
			}),
			jsonResponse(200, false),
		]);

		await expect(service(client).mintDeviceToken(kitchen, validSession)).rejects.toHaveProperty(
			'err',
			JellyfinAuthErrors.DEVICE_TOKEN_REFUSED.err,
		);
	});

	it('refuses a token minted against a different account', async () => {
		const { client } = createHTTPClient([
			jsonResponse(200, {
				Code: 'ABC123',
				Secret: 'secret-1',
			}),
			jsonResponse(200, true),
			jsonResponse(200, {
				AccessToken: 'kitchen-token',
				ServerId: 's1',
				User: {
					Id: 'user-2',
				},
			}),
		]);

		await expect(service(client).mintDeviceToken(kitchen, validSession)).rejects.toHaveProperty(
			'err',
			JellyfinAuthErrors.DEVICE_TOKEN_REFUSED.err,
		);
	});
});

describe('fetchServerDetails', () => {
	it('returns the server name from /System/Info/Public', async () => {
		const { calls, client } = createHTTPClient([
			jsonResponse(200, {
				ServerName: 'My Jellyfin',
				Version: '10.9.0',
			}),
		]);
		const details = await makeService({
			client,
		}).fetchServerDetails();
		expect(details.ServerName).toBe('My Jellyfin');
		expect(calls[0].pathOrUrl).toBe('/System/Info/Public');
	});

	it('returns an empty result on a non-success status', async () => {
		const { client } = createHTTPClient([
			jsonResponse(500, {}),
		]);
		const details = await makeService({
			client,
		}).fetchServerDetails();
		expect(details.ServerName).toBeUndefined();
	});

	it('returns an empty result on a network error', async () => {
		const { client } = createHTTPClient([
			new Error('network error'),
		]);
		const details = await makeService({
			client,
		}).fetchServerDetails();
		expect(details.ServerName).toBeUndefined();
	});

	it('returns an empty result for a malformed body', async () => {
		const { client } = createHTTPClient([
			jsonResponse(200),
		]);
		const details = await makeService({
			client,
		}).fetchServerDetails();
		expect(details.ServerName).toBeUndefined();
	});

	it('mock mode returns the mock server name without a request', async () => {
		const { calls, client } = createHTTPClient([]);
		const details = await makeService({
			client,
			isMockMode: true,
		}).fetchServerDetails();
		expect(details.ServerName).toBe('atolla mock server');
		expect(calls.length).toBe(0);
	});
});

describe('validateSession', () => {
	it('returns false for null input', async () => {
		// biome-ignore lint/suspicious/noExplicitAny: intentional bad input for test
		expect(await makeService().validateSession(null as any)).toBe(false);
	});

	it('returns false when serverUrl is not a string', async () => {
		expect(
			await makeService().validateSession({
				...validSession,
				// biome-ignore lint/suspicious/noExplicitAny: intentional bad input for test
				serverUrl: undefined as any,
			}),
		).toBe(false);
	});

	it('mock: returns false when access token is empty', async () => {
		expect(
			await makeService({
				isMockMode: true,
			}).validateSession({
				...validSession,
				accessToken: '',
			}),
		).toBe(false);
	});

	it('returns false on network error', async () => {
		const client = stubClient({
			get: () => Promise.reject(new Error('network error')),
		});
		expect(
			await makeService({
				client,
			}).validateSession(validSession),
		).toBe(false);
	});

	it('returns false on non-success HTTP status', async () => {
		const { client } = createHTTPClient([
			jsonResponse(401, {}),
		]);
		expect(
			await makeService({
				client,
			}).validateSession(validSession),
		).toBe(false);
	});
});

describe('probeInitialAlbums', () => {
	it('throws FAILED_TO_FETCH_DATA for an invalid session', async () => {
		// biome-ignore lint/suspicious/noExplicitAny: intentional bad input for test
		await expect(makeService().probeInitialAlbums({} as any)).rejects.toBe(
			AuthErrors.FAILED_TO_FETCH_DATA,
		);
	});

	it('throws FAILED_TO_FETCH_DATA on non-success HTTP status', async () => {
		const { client } = createHTTPClient([
			jsonResponse(403, {}),
		]);
		await expect(
			makeService({
				client,
			}).probeInitialAlbums(validSession),
		).rejects.toBe(AuthErrors.FAILED_TO_FETCH_DATA);
	});

	it('throws FAILED_TO_FETCH_DATA on network error', async () => {
		const client = stubClient({
			get: () => Promise.reject(new Error('network error')),
		});
		await expect(
			makeService({
				client,
			}).probeInitialAlbums(validSession),
		).rejects.toBe(AuthErrors.FAILED_TO_FETCH_DATA);
	});
});

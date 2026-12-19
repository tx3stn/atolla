import { describe, expect, it } from 'bun:test';
import Strings from 'atolla_app/src/Strings';
import { InMemoryKeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import type { PendingScrobble } from 'atolla_player/src/services/ScrobbleService';
import type { HttpTransport } from 'atolla_sync/src/api/Transport';
import { IntegrationErrors } from '../IntegrationErrors';
import { AtollaStatsClient } from './Client';
import { AtollaStatsConnection } from './Connection';

const valid = '{"code":200,"message":"Token valid.","valid":true,"user_name":"kitchen"}';

const play: PendingScrobble = {
	details: {
		artistNames: [
			'Test Artist',
		],
		durationSeconds: 215,
		serverId: 'server-1',
		trackId: 'track-1',
		trackName: 'Test Track',
	},
	line: 'line-1',
	playedAtMs: 1765195415000,
	playedMs: 215000,
	trackId: 'track-1',
};

async function connectedTo(transport: HttpTransport, toasts: Array<string> = []) {
	const atollaStats = connection(transport, new InMemoryKeyValueStore(), toasts);
	await atollaStats.connect('http://stats.local:9199', 'token-1');
	return atollaStats;
}

describe('AtollaStatsConnection', () => {
	describe('connect', () => {
		it('is connected once the server says the token is valid', async () => {
			const { transport } = server(valid);
			const atollaStats = connection(transport);

			await atollaStats.connect('http://stats.local:9199', 'token-1');

			expect(atollaStats.connected()).toEqual({
				token: 'token-1',
				url: 'http://stats.local:9199',
			});
		});

		it('adds https and drops a trailing slash from the address', async () => {
			const { transport, urls } = server(valid);
			const atollaStats = connection(transport);

			await atollaStats.connect(' stats.local:9199/ ', 'token-1');

			expect(urls).toEqual([
				'https://stats.local:9199/listenbrainz/1/validate-token',
			]);
			expect(atollaStats.connected()?.url).toBe('https://stats.local:9199');
		});

		it('trims the token', async () => {
			const { authorizations, transport } = server(valid);
			const atollaStats = connection(transport);

			await atollaStats.connect('http://stats.local:9199', ' token-1 \n');

			expect(authorizations).toEqual([
				'Token token-1',
			]);
			expect(atollaStats.connected()?.token).toBe('token-1');
		});

		it('keeps nothing when the server says the token is not valid', async () => {
			const { transport } = server('{"code":200,"message":"Token invalid.","valid":false}');
			const store = new InMemoryKeyValueStore();
			const atollaStats = connection(transport, store);

			expect(atollaStats.connect('http://stats.local:9199', 'unknown')).rejects.toBe(
				IntegrationErrors.UNAUTHORIZED,
			);
			expect(atollaStats.connected()).toBeNull();
			expect(await store.exists('connection')).toBe(false);
		});

		it('keeps nothing when the answer does not say the token is valid', async () => {
			const { transport } = server('{"status":"ok"}');
			const store = new InMemoryKeyValueStore();
			const atollaStats = connection(transport, store);

			expect(atollaStats.connect('http://stats.local:9199', 'token-1')).rejects.toBe(
				IntegrationErrors.UNAUTHORIZED,
			);
			expect(atollaStats.connected()).toBeNull();
			expect(await store.exists('connection')).toBe(false);
		});

		it('tells its listeners', async () => {
			const { transport } = server(valid);
			const atollaStats = connection(transport);
			let heard = 0;
			atollaStats.subscribe(() => {
				heard += 1;
			});

			await atollaStats.connect('http://stats.local:9199', 'token-1');

			expect(heard).toBe(1);
		});
	});

	describe('disconnect', () => {
		it('forgets the token and keeps the address', async () => {
			const { transport } = server(valid);
			const atollaStats = connection(transport);
			await atollaStats.connect('http://stats.local:9199', 'token-1');

			await atollaStats.disconnect();

			expect(atollaStats.connected()).toBeNull();
			expect(atollaStats.savedUrl()).toBe('http://stats.local:9199');
		});

		it('tells its listeners', async () => {
			const { transport } = server(valid);
			const atollaStats = connection(transport);
			await atollaStats.connect('http://stats.local:9199', 'token-1');
			let heard = 0;
			atollaStats.subscribe(() => {
				heard += 1;
			});

			await atollaStats.disconnect();

			expect(heard).toBe(1);
		});
	});

	describe('load', () => {
		it('restores a saved connection', async () => {
			const { transport } = server(valid);
			const store = new InMemoryKeyValueStore();
			await connection(transport, store).connect('http://stats.local:9199', 'token-1');
			const restored = connection(transport, store);

			await restored.load();

			expect(restored.connected()).toEqual({
				token: 'token-1',
				url: 'http://stats.local:9199',
			});
		});

		it('restores the address without the token after a disconnect', async () => {
			const { transport } = server(valid);
			const store = new InMemoryKeyValueStore();
			const first = connection(transport, store);
			await first.connect('http://stats.local:9199', 'token-1');
			await first.disconnect();
			const restored = connection(transport, store);

			await restored.load();

			expect(restored.connected()).toBeNull();
			expect(restored.savedUrl()).toBe('http://stats.local:9199');
		});

		it('is not connected when nothing was saved', async () => {
			const { transport } = server(valid);
			const atollaStats = connection(transport);

			await atollaStats.load();

			expect(atollaStats.connected()).toBeNull();
			expect(atollaStats.savedUrl()).toBe('');
		});
	});

	describe('transport', () => {
		it('sends listens to the saved server with the saved token when live', async () => {
			const { listens, transport } = listening();
			const atollaStats = await connectedTo(transport);

			await atollaStats.transport(true)?.submitListen(play);

			expect(listens).toEqual([
				{
					authorization: 'Token token-1',
					url: 'http://stats.local:9199/listenbrainz/1/submit-listens',
				},
			]);
		});

		it('keeps the play queued without asking the server when not live', async () => {
			const { listens, transport } = listening();
			const atollaStats = await connectedTo(transport);

			await expect(atollaStats.transport(false)?.submitListen(play)).rejects.toBe(
				IntegrationErrors.OFFLINE,
			);
			expect(listens).toEqual([]);
		});

		it('is not there while disconnected', async () => {
			const { transport } = listening();
			const atollaStats = await connectedTo(transport);

			await atollaStats.disconnect();

			expect(atollaStats.transport(true)).toBeNull();
			expect(atollaStats.transport(false)).toBeNull();
		});

		it('says the token was refused once, even after the transport is rebuilt', async () => {
			const { transport } = listening(401, '{"code":401,"error":"Invalid authorization token."}');
			const toasts: Array<string> = [];
			const atollaStats = await connectedTo(transport, toasts);

			await atollaStats
				.transport(true)
				?.submitListen(play)
				.catch(() => {});
			await atollaStats
				.transport(true)
				?.submitListen(play)
				.catch(() => {});

			expect(toasts).toEqual([
				Strings.errorsAtollaStatsTokenRevoked(),
			]);
		});

		it('says the token was refused again after reconnecting', async () => {
			const { transport } = listening(401, '{"code":401,"error":"Invalid authorization token."}');
			const toasts: Array<string> = [];
			const atollaStats = await connectedTo(transport, toasts);

			await atollaStats
				.transport(true)
				?.submitListen(play)
				.catch(() => {});
			await atollaStats.connect('http://stats.local:9199', 'token-2');
			await atollaStats
				.transport(true)
				?.submitListen(play)
				.catch(() => {});

			expect(toasts).toEqual([
				Strings.errorsAtollaStatsTokenRevoked(),
				Strings.errorsAtollaStatsTokenRevoked(),
			]);
		});
	});
});

function connection(
	transport: HttpTransport,
	store = new InMemoryKeyValueStore(),
	toasts: Array<string> = [],
) {
	return new AtollaStatsConnection({
		createClient: (url, token, onUnauthorized) =>
			new AtollaStatsClient(transport, url, token, onUnauthorized),
		showToast: (message) => toasts.push(message),
		store,
	});
}

function listening(statusCode = 200, body = '{"status":"ok"}') {
	const listens: Array<{
		authorization?: string;
		url: string;
	}> = [];
	const answer = (code: number, text: string) =>
		Promise.resolve({
			body: new TextEncoder().encode(text),
			headers: {},
			statusCode: code,
		});
	const transport: HttpTransport = {
		get: () => answer(200, valid),
		post: (url, _requestBody, headers) => {
			listens.push({
				authorization: headers?.Authorization,
				url,
			});
			return answer(statusCode, body);
		},
		put: () => Promise.reject(new Error('unused')),
	};

	return {
		listens,
		transport,
	};
}

function server(body: string) {
	const authorizations: Array<string | undefined> = [];
	const urls: Array<string> = [];
	const transport: HttpTransport = {
		get: (url, headers) => {
			urls.push(url);
			authorizations.push(headers?.Authorization);
			return Promise.resolve({
				body: new TextEncoder().encode(body),
				headers: {},
				statusCode: 200,
			});
		},
		post: () => Promise.reject(new Error('unused')),
		put: () => Promise.reject(new Error('unused')),
	};

	return {
		authorizations,
		transport,
		urls,
	};
}

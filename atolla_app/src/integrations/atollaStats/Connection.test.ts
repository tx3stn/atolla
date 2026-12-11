import { describe, expect, it } from 'bun:test';
import { InMemoryKeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import type { HttpTransport } from 'atolla_sync/src/api/Transport';
import { IntegrationErrors } from '../IntegrationErrors';
import { AtollaStatsClient } from './Client';
import { AtollaStatsConnection } from './Connection';

const valid = '{"code":200,"message":"Token valid.","valid":true,"user_name":"kitchen"}';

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

			expect(urls).toEqual(['https://stats.local:9199/listenbrainz/1/validate-token']);
			expect(atollaStats.connected()?.url).toBe('https://stats.local:9199');
		});

		it('trims the token', async () => {
			const { authorizations, transport } = server(valid);
			const atollaStats = connection(transport);

			await atollaStats.connect('http://stats.local:9199', ' token-1 \n');

			expect(authorizations).toEqual(['Token token-1']);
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

			expect(restored.connected()).toEqual({ token: 'token-1', url: 'http://stats.local:9199' });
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
});

function connection(transport: HttpTransport, store = new InMemoryKeyValueStore()) {
	return new AtollaStatsConnection({
		createClient: (url, token) => new AtollaStatsClient(transport, url, token),
		store,
	});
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

	return { authorizations, transport, urls };
}

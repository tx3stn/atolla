import { describe, expect, it } from 'bun:test';
import { InMemoryKeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import type { HttpResponse, HttpTransport } from 'atolla_sync/src/api/Transport';
import { IntegrationErrors } from '../IntegrationErrors';
import { AudioMuseClient } from './Client';
import { AudioMuseConnection } from './Connection';

function server(statusCode: number, body: string) {
	const urls: Array<string> = [];
	const authorizations: Array<string | undefined> = [];
	const response: HttpResponse = {
		body: new TextEncoder().encode(body),
		headers: {},
		statusCode,
	};
	const transport: HttpTransport = {
		get: (url, headers) => {
			urls.push(url);
			authorizations.push(headers?.Authorization);
			return Promise.resolve(response);
		},
		post: (url, _body, headers) => {
			urls.push(url);
			authorizations.push(headers?.Authorization);
			return Promise.resolve(response);
		},
		put: () => Promise.reject(new Error('unused')),
	};

	return {
		authorizations,
		transport,
		urls,
	};
}

function connection(transport: HttpTransport, store = new InMemoryKeyValueStore()) {
	return new AudioMuseConnection({
		createClient: (url, token) => new AudioMuseClient(transport, url, token, () => 'user-1'),
		downloadedTracks: () => [],
		store,
	});
}

const audioMuse = '{"app_version":"v1.0.0"}';

describe('AudioMuseConnection', () => {
	describe('connect', () => {
		it('is connected once the server says which version it runs', async () => {
			const { transport } = server(200, audioMuse);
			const audioMuseConnection = connection(transport);

			await audioMuseConnection.connect('http://audiomuse.local:8000', 'token-1');

			expect(audioMuseConnection.connected()).toEqual({
				token: 'token-1',
				url: 'http://audiomuse.local:8000',
			});
		});

		it('adds https and drops a trailing slash from the address', async () => {
			const { transport, urls } = server(200, audioMuse);
			const audioMuseConnection = connection(transport);

			await audioMuseConnection.connect(' audiomuse.local:8000/ ', 'token-1');

			expect(urls).toEqual([
				'https://audiomuse.local:8000/api/version',
			]);
			expect(audioMuseConnection.connected()?.url).toBe('https://audiomuse.local:8000');
		});

		it('trims the token', async () => {
			const { authorizations, transport } = server(200, audioMuse);
			const audioMuseConnection = connection(transport);

			await audioMuseConnection.connect('http://audiomuse.local:8000', ' token-1 \n');

			expect(authorizations).toEqual([
				'Bearer token-1',
			]);
			expect(audioMuseConnection.connected()?.token).toBe('token-1');
		});

		it('refuses a server that does not say which version it runs', async () => {
			const { transport } = server(200, '{"appName":"Lidarr"}');
			const audioMuseConnection = connection(transport);

			await expect(audioMuseConnection.connect('http://lidarr.local:8686', 'token-1')).rejects.toBe(
				IntegrationErrors.WRONG_SERVICE,
			);
			expect(audioMuseConnection.connected()).toBeNull();
		});

		it('keeps nothing when the token is refused', async () => {
			const { transport } = server(401, '{"error":"Unauthorized"}');
			const store = new InMemoryKeyValueStore();
			const audioMuseConnection = connection(transport, store);

			await expect(
				audioMuseConnection.connect('http://audiomuse.local:8000', 'wrong'),
			).rejects.toBe(IntegrationErrors.UNAUTHORIZED);
			expect(audioMuseConnection.connected()).toBeNull();
			expect(await store.exists('connection')).toBe(false);
		});

		it('tells its listeners', async () => {
			const { transport } = server(200, audioMuse);
			const audioMuseConnection = connection(transport);
			let heard = 0;
			audioMuseConnection.subscribe(() => {
				heard += 1;
			});

			await audioMuseConnection.connect('http://audiomuse.local:8000', 'token-1');

			expect(heard).toBe(1);
		});
	});

	describe('disconnect', () => {
		it('forgets the token and keeps the address', async () => {
			const { transport } = server(200, audioMuse);
			const audioMuseConnection = connection(transport);
			await audioMuseConnection.connect('http://audiomuse.local:8000', 'token-1');

			await audioMuseConnection.disconnect();

			expect(audioMuseConnection.connected()).toBeNull();
			expect(audioMuseConnection.savedUrl()).toBe('http://audiomuse.local:8000');
		});

		it('tells its listeners', async () => {
			const { transport } = server(200, audioMuse);
			const audioMuseConnection = connection(transport);
			await audioMuseConnection.connect('http://audiomuse.local:8000', 'token-1');
			let heard = 0;
			audioMuseConnection.subscribe(() => {
				heard += 1;
			});

			await audioMuseConnection.disconnect();

			expect(heard).toBe(1);
		});
	});

	describe('transport', () => {
		it('talks to the saved server with the saved token when live', async () => {
			const { authorizations, transport, urls } = server(200, audioMuse);
			const audioMuseConnection = connection(transport);
			await audioMuseConnection.connect('http://audiomuse.local:8000', 'token-1');

			await audioMuseConnection.transport(true)?.searchLyrics('hold on', 10);

			expect(urls[1]).toBe('http://audiomuse.local:8000/api/lyrics/search/text');
			expect(authorizations[1]).toBe('Bearer token-1');
		});

		it('finds nothing without asking the server when not live', async () => {
			const { transport, urls } = server(200, audioMuse);
			const audioMuseConnection = connection(transport);
			await audioMuseConnection.connect('http://audiomuse.local:8000', 'token-1');

			const offline = audioMuseConnection.transport(false);
			const lyricsMatches = await offline?.searchLyrics('hold on', 10);
			const descriptionMatches = await offline?.searchDescription('calm piano', 200);
			const forYouMix = await offline?.forYouMix(200);

			expect(lyricsMatches).toEqual([]);
			expect(descriptionMatches).toEqual([]);
			expect(forYouMix).toEqual([]);
			expect(urls).toEqual([
				'http://audiomuse.local:8000/api/version',
			]);
		});

		it('is not there while disconnected', async () => {
			const { transport } = server(200, audioMuse);
			const audioMuseConnection = connection(transport);
			await audioMuseConnection.connect('http://audiomuse.local:8000', 'token-1');

			await audioMuseConnection.disconnect();

			expect(audioMuseConnection.transport(true)).toBeNull();
			expect(audioMuseConnection.transport(false)).toBeNull();
		});
	});

	describe('load', () => {
		it('restores a saved connection', async () => {
			const { transport } = server(200, audioMuse);
			const store = new InMemoryKeyValueStore();
			await connection(transport, store).connect('http://audiomuse.local:8000', 'token-1');
			const restored = connection(transport, store);

			await restored.load();

			expect(restored.connected()).toEqual({
				token: 'token-1',
				url: 'http://audiomuse.local:8000',
			});
		});

		it('restores the address without the token after a disconnect', async () => {
			const { transport } = server(200, audioMuse);
			const store = new InMemoryKeyValueStore();
			const first = connection(transport, store);
			await first.connect('http://audiomuse.local:8000', 'token-1');
			await first.disconnect();
			const restored = connection(transport, store);

			await restored.load();

			expect(restored.connected()).toBeNull();
			expect(restored.savedUrl()).toBe('http://audiomuse.local:8000');
		});

		it('is not connected when nothing was saved', async () => {
			const { transport } = server(200, audioMuse);
			const audioMuseConnection = connection(transport);

			await audioMuseConnection.load();

			expect(audioMuseConnection.connected()).toBeNull();
			expect(audioMuseConnection.savedUrl()).toBe('');
		});
	});
});

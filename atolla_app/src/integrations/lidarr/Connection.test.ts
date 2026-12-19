import { describe, expect, it } from 'bun:test';
import { InMemoryKeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import type { HttpResponse, HttpTransport } from 'atolla_sync/src/api/Transport';
import { IntegrationErrors } from '../IntegrationErrors';
import { LidarrClient } from './Client';
import { LidarrConnection } from './Connection';
import { UpcomingService } from './UpcomingService';

function server(statusCode: number, body: string) {
	const urls: Array<string> = [];
	const keys: Array<string | undefined> = [];
	const response: HttpResponse = {
		body: new TextEncoder().encode(body),
		headers: {},
		statusCode,
	};
	const noUpcomingAlbums: HttpResponse = {
		body: new TextEncoder().encode('[]'),
		headers: {},
		statusCode: 200,
	};
	const transport: HttpTransport = {
		get: (url, headers) => {
			urls.push(url);
			keys.push(headers?.['X-Api-Key']);
			return Promise.resolve(url.includes('/api/v1/calendar') ? noUpcomingAlbums : response);
		},
		post: () => Promise.reject(new Error('unused')),
		put: () => Promise.reject(new Error('unused')),
	};

	return {
		keys,
		transport,
		urls,
	};
}

function connection(
	transport: HttpTransport,
	store = new InMemoryKeyValueStore(),
	upcoming = new UpcomingService(new InMemoryKeyValueStore()),
) {
	return new LidarrConnection({
		createClient: (url, apiKey) => new LidarrClient(transport, url, apiKey),
		store,
		upcoming,
	});
}

const lidarr = '{"appName":"Lidarr"}';

describe('LidarrConnection', () => {
	describe('connect', () => {
		it('is connected once the server says it is lidarr', async () => {
			const { transport } = server(200, lidarr);
			const lidarrConnection = connection(transport);

			await lidarrConnection.connect('http://lidarr.local:8686', 'key-1');

			expect(lidarrConnection.connected()).toEqual({
				apiKey: 'key-1',
				url: 'http://lidarr.local:8686',
			});
		});

		it('adds https and drops a trailing slash from the address', async () => {
			const { transport, urls } = server(200, lidarr);
			const lidarrConnection = connection(transport);

			await lidarrConnection.connect(' lidarr.local:8686/ ', 'key-1');

			expect(urls).toEqual([
				'https://lidarr.local:8686/api/v1/system/status',
			]);
			expect(lidarrConnection.connected()?.url).toBe('https://lidarr.local:8686');
		});

		it('trims the api key', async () => {
			const { keys, transport } = server(200, lidarr);
			const lidarrConnection = connection(transport);

			await lidarrConnection.connect('http://lidarr.local:8686', ' key-1 \n');

			expect(keys).toEqual([
				'key-1',
			]);
			expect(lidarrConnection.connected()?.apiKey).toBe('key-1');
		});

		it('refuses a server that is not lidarr', async () => {
			const { transport } = server(200, '{"appName":"Sonarr"}');
			const lidarrConnection = connection(transport);

			await expect(lidarrConnection.connect('http://sonarr.local:8989', 'key-1')).rejects.toBe(
				IntegrationErrors.WRONG_SERVICE,
			);
			expect(lidarrConnection.connected()).toBeNull();
		});

		it('keeps nothing when the key is refused', async () => {
			const { transport } = server(401, '');
			const store = new InMemoryKeyValueStore();
			const lidarrConnection = connection(transport, store);

			await expect(lidarrConnection.connect('http://lidarr.local:8686', 'wrong')).rejects.toBe(
				IntegrationErrors.UNAUTHORIZED,
			);
			expect(lidarrConnection.connected()).toBeNull();
			expect(await store.exists('connection')).toBe(false);
		});

		it('tells its listeners', async () => {
			const { transport } = server(200, lidarr);
			const lidarrConnection = connection(transport);
			let heard = 0;
			lidarrConnection.subscribe(() => {
				heard += 1;
			});

			await lidarrConnection.connect('http://lidarr.local:8686', 'key-1');

			expect(heard).toBe(1);
		});
	});

	describe('disconnect', () => {
		it('forgets the api key and keeps the address', async () => {
			const { transport } = server(200, lidarr);
			const lidarrConnection = connection(transport);
			await lidarrConnection.connect('http://lidarr.local:8686', 'key-1');

			await lidarrConnection.disconnect();

			expect(lidarrConnection.connected()).toBeNull();
			expect(lidarrConnection.savedUrl()).toBe('http://lidarr.local:8686');
		});

		it('forgets the upcoming albums', async () => {
			const { transport } = server(200, lidarr);
			const upcoming = new UpcomingService(new InMemoryKeyValueStore());
			const lidarrConnection = connection(transport, new InMemoryKeyValueStore(), upcoming);
			await lidarrConnection.connect('http://lidarr.local:8686', 'key-1');
			const calendar = server(
				200,
				'[{"artist":{"artistName":"Converge"},"id":1,"releaseDate":"2026-12-05T00:00:00Z","title":"Axe to Fall"}]',
			);
			await upcoming.refresh(
				new LidarrClient(calendar.transport, 'http://lidarr.local:8686', 'key-1'),
				new Date(2026, 10, 19),
			);

			await lidarrConnection.disconnect();

			expect(upcoming.albums(new Date(2026, 10, 19))).toEqual([]);
		});

		it('tells its listeners', async () => {
			const { transport } = server(200, lidarr);
			const lidarrConnection = connection(transport);
			await lidarrConnection.connect('http://lidarr.local:8686', 'key-1');
			let heard = 0;
			lidarrConnection.subscribe(() => {
				heard += 1;
			});

			await lidarrConnection.disconnect();

			expect(heard).toBe(1);
		});
	});

	describe('transport', () => {
		it('asks the saved server with the saved key when live', async () => {
			const { keys, transport, urls } = server(200, lidarr);
			const lidarrConnection = connection(transport);
			await lidarrConnection.connect('http://lidarr.local:8686', 'key-1');

			await lidarrConnection.transport(true)?.upcomingAlbums(new Date(2026, 10, 19));

			expect(urls[1]).toStartWith('http://lidarr.local:8686/api/v1/calendar');
			expect(keys[1]).toBe('key-1');
		});

		it('answers from the saved albums without asking the server when not live', async () => {
			const { transport, urls } = server(200, lidarr);
			const upcomingStore = new InMemoryKeyValueStore();
			await upcomingStore.storeString(
				'upcoming_v1',
				'[{"artistName":"Converge","id":"1","releaseDate":"2026-12-05T00:00:00Z","title":"Axe to Fall"}]',
			);
			const lidarrConnection = connection(
				transport,
				new InMemoryKeyValueStore(),
				new UpcomingService(upcomingStore),
			);
			await lidarrConnection.connect('http://lidarr.local:8686', 'key-1');

			const albums = await lidarrConnection
				.transport(false)
				?.upcomingAlbums(new Date(2026, 10, 19));

			expect(albums?.map((album) => album.title)).toEqual([
				'Axe to Fall',
			]);
			expect(urls).toEqual([
				'http://lidarr.local:8686/api/v1/system/status',
			]);
		});

		it('is not there while disconnected', async () => {
			const { transport } = server(200, lidarr);
			const lidarrConnection = connection(transport);
			await lidarrConnection.connect('http://lidarr.local:8686', 'key-1');

			await lidarrConnection.disconnect();

			expect(lidarrConnection.transport(true)).toBeNull();
			expect(lidarrConnection.transport(false)).toBeNull();
		});
	});

	describe('load', () => {
		it('restores a saved connection', async () => {
			const { transport } = server(200, lidarr);
			const store = new InMemoryKeyValueStore();
			await connection(transport, store).connect('http://lidarr.local:8686', 'key-1');
			const restored = connection(transport, store);

			await restored.load();

			expect(restored.connected()).toEqual({
				apiKey: 'key-1',
				url: 'http://lidarr.local:8686',
			});
		});

		it('restores the address without the key after a disconnect', async () => {
			const { transport } = server(200, lidarr);
			const store = new InMemoryKeyValueStore();
			const first = connection(transport, store);
			await first.connect('http://lidarr.local:8686', 'key-1');
			await first.disconnect();
			const restored = connection(transport, store);

			await restored.load();

			expect(restored.connected()).toBeNull();
			expect(restored.savedUrl()).toBe('http://lidarr.local:8686');
		});

		it('is not connected when nothing was saved', async () => {
			const { transport } = server(200, lidarr);
			const lidarrConnection = connection(transport);

			await lidarrConnection.load();

			expect(lidarrConnection.connected()).toBeNull();
			expect(lidarrConnection.savedUrl()).toBe('');
		});
	});
});

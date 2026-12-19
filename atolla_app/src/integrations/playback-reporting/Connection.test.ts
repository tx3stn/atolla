import { describe, expect, it } from 'bun:test';
import { InMemoryKeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import type { HttpTransport } from 'atolla_sync/src/api/Transport';
import { IntegrationErrors } from '../IntegrationErrors';
import { PlaybackReportingClient } from './Client';
import { PlaybackReportingConnection } from './Connection';

describe('PlaybackReportingConnection', () => {
	describe('connect', () => {
		it('checks the plugin is there with an empty list of plays', async () => {
			const { requests, transport } = server(200, '[]');

			await connection(transport).connect();

			expect(requests).toEqual([
				{
					body: '[]',
					url: 'http://jellyfin.local:8096/user_usage_stats/offline_activity',
				},
			]);
		});

		it('is connected once the plugin answers', async () => {
			const { transport } = server(200, '[]');
			const playbackReporting = connection(transport);

			await playbackReporting.connect();

			expect(playbackReporting.connected()).toBe(true);
		});

		it('keeps nothing when the plugin is missing', async () => {
			const { transport } = server(404, '');
			const store = new InMemoryKeyValueStore();
			const playbackReporting = connection(transport, store);

			expect(playbackReporting.connect()).rejects.toBe(IntegrationErrors.PLUGIN_MISSING);
			expect(playbackReporting.connected()).toBe(false);
			expect(await store.exists('enabled')).toBe(false);
		});

		it('tells its listeners', async () => {
			const { transport } = server(200, '[]');
			const playbackReporting = connection(transport);
			let heard = 0;
			playbackReporting.subscribe(() => {
				heard += 1;
			});

			await playbackReporting.connect();

			expect(heard).toBe(1);
		});
	});

	describe('disconnect', () => {
		it('is no longer connected', async () => {
			const { transport } = server(200, '[]');
			const playbackReporting = connection(transport);
			await playbackReporting.connect();

			await playbackReporting.disconnect();

			expect(playbackReporting.connected()).toBe(false);
		});

		it('tells its listeners', async () => {
			const { transport } = server(200, '[]');
			const playbackReporting = connection(transport);
			await playbackReporting.connect();
			let heard = 0;
			playbackReporting.subscribe(() => {
				heard += 1;
			});

			await playbackReporting.disconnect();

			expect(heard).toBe(1);
		});
	});

	describe('load', () => {
		it('restores a saved connection', async () => {
			const { transport } = server(200, '[]');
			const store = new InMemoryKeyValueStore();
			await connection(transport, store).connect();
			const restored = connection(transport, store);

			await restored.load();

			expect(restored.connected()).toBe(true);
		});

		it('stays disconnected after a disconnect was saved', async () => {
			const { transport } = server(200, '[]');
			const store = new InMemoryKeyValueStore();
			const first = connection(transport, store);
			await first.connect();
			await first.disconnect();
			const restored = connection(transport, store);

			await restored.load();

			expect(restored.connected()).toBe(false);
		});

		it('is not connected when nothing was saved', async () => {
			const { transport } = server(200, '[]');
			const playbackReporting = connection(transport);

			await playbackReporting.load();

			expect(playbackReporting.connected()).toBe(false);
		});
	});

	describe('transport', () => {
		it('reports plays to the jellyfin server when live', async () => {
			const { requests, transport } = server(200, '[{"Status":"Added"}]');
			const playbackReporting = await connected(transport);

			await playbackReporting
				.transport(true)
				?.reportPlay('track-1', '2026-12-01T10:15:30.123Z', 184);

			expect(requests).toEqual([
				{
					body: '[{"Date":"2026-12-01T10:15:30.123Z","ItemId":"track-1","PlayDuration":184}]',
					url: 'http://jellyfin.local:8096/user_usage_stats/offline_activity',
				},
			]);
		});

		it('keeps the play queued without asking the server when not live', async () => {
			const { requests, transport } = server(200, '[{"Status":"Added"}]');
			const playbackReporting = await connected(transport);

			await expect(
				playbackReporting.transport(false)?.reportPlay('track-1', '2026-12-01T10:15:30.123Z', 184),
			).rejects.toBe(IntegrationErrors.OFFLINE);
			expect(requests).toEqual([]);
		});

		it('is not there while disabled', async () => {
			const { transport } = server(200, '[]');
			const playbackReporting = await connected(transport);

			await playbackReporting.disconnect();

			expect(playbackReporting.transport(true)).toBeNull();
			expect(playbackReporting.transport(false)).toBeNull();
		});
	});
});

function server(statusCode: number, body: string) {
	const requests: Array<{
		body: string;
		url: string;
	}> = [];
	const transport: HttpTransport = {
		get: () => Promise.reject(new Error('unused')),
		post: (url, requestBody) => {
			requests.push({
				body: new TextDecoder().decode(requestBody),
				url,
			});
			return Promise.resolve({
				body: new TextEncoder().encode(body),
				headers: {},
				statusCode,
			});
		},
		put: () => Promise.reject(new Error('unused')),
	};

	return {
		requests,
		transport,
	};
}

function connection(transport: HttpTransport, store = new InMemoryKeyValueStore()) {
	return new PlaybackReportingConnection({
		createClient: () =>
			new PlaybackReportingClient(transport, 'http://jellyfin.local:8096', 'auth'),
		store,
	});
}

async function connected(transport: HttpTransport): Promise<PlaybackReportingConnection> {
	const store = new InMemoryKeyValueStore();
	await store.storeString('enabled', 'true');
	const playbackReporting = connection(transport, store);
	await playbackReporting.load();
	return playbackReporting;
}

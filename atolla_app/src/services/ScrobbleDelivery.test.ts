import { describe, expect, it, spyOn } from 'bun:test';
import { InMemoryKeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import { LiveTransport } from 'atolla_jellyfin/src/transports/Live';
import {
	type NativeScrobbleQueue,
	type PendingScrobble,
	ScrobbleService,
} from 'atolla_player/src/services/ScrobbleService';
import type { HttpTransport } from 'atolla_sync/src/api/Transport';
import type { IHTTPClient } from 'valdi_http/src/IHTTPClient';
import { PlaybackReportingClient } from '../integrations/playbackReporting/Client';
import { PlaybackReportingConnection } from '../integrations/playbackReporting/Connection';

const TEST_NOW = Date.UTC(2026, 0, 15, 0, 0, 0);

type FakeQueue = NativeScrobbleQueue & { entries: Array<PendingScrobble> };

function createQueue(initial: Array<Omit<PendingScrobble, 'line'>> = []): FakeQueue {
	const entries: Array<PendingScrobble> = initial.map((entry) => ({
		...entry,
		line: `${entry.trackId}\t${entry.playedAtMs}\t${entry.playedMs}`,
	}));
	return {
		ack: (line: string) => {
			const index = entries.findIndex((e) => e.line === line);
			if (index >= 0) {
				entries.splice(index, 1);
			}
		},
		entries,
		read: () => [...entries],
	};
}

// exercises the real ScrobbleService -> LiveTransport -> HTTP path (the delivery seam), rather than
// a stubbed deliverScrobble
describe('ScrobbleService with LiveTransport', () => {
	function createHTTPClient(
		statusCode: number,
		body?: Uint8Array,
	): { calls: Array<{ method: string; pathOrUrl: string }>; client: IHTTPClient } {
		const calls: Array<{ method: string; pathOrUrl: string }> = [];
		const respond = (method: string) => (pathOrUrl: string) => {
			calls.push({ method, pathOrUrl });
			return Promise.resolve({ body, headers: {}, statusCode });
		};
		const client = { delete: respond('delete'), get: respond('get'), post: respond('post') };
		return { calls, client: client as unknown as IHTTPClient };
	}

	function serviceWith(client: IHTTPClient, queue: FakeQueue): ScrobbleService {
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);
		return new ScrobbleService({
			deliverScrobble: (trackId, playedAtIso) =>
				transport.scrobbleTrackPlayed(trackId, playedAtIso),
			now: () => TEST_NOW,
			queue,
			reportPlay: () => Promise.resolve(),
		});
	}

	it('delivers a native pending scrobble to the server and acks it on 200', async () => {
		const { calls, client } = createHTTPClient(200);
		const queue = createQueue([{ playedAtMs: TEST_NOW - 1000, playedMs: 0, trackId: 'track-1' }]);
		const service = serviceWith(client, queue);

		await service.syncFromNative();

		expect(calls).toHaveLength(1);
		expect(calls[0].method).toBe('post');
		expect(calls[0].pathOrUrl).toContain('/UserPlayedItems/track-1');
		expect(calls[0].pathOrUrl).toContain('datePlayed=');
		expect(queue.entries).toHaveLength(0);
	});

	it('keeps the scrobble queued when the token has been revoked', async () => {
		const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const { calls, client } = createHTTPClient(401);
			const queue = createQueue([{ playedAtMs: TEST_NOW - 1000, playedMs: 0, trackId: 'track-1' }]);
			const service = serviceWith(client, queue);

			await service.syncFromNative();

			expect(calls).toHaveLength(1);
			expect(queue.entries).toHaveLength(1);
		} finally {
			warnSpy.mockRestore();
		}
	});

	it('keeps the scrobble queued and logs when the server returns 400', async () => {
		const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const { calls, client } = createHTTPClient(400, new TextEncoder().encode('{"Error":"bad"}'));
			const queue = createQueue([{ playedAtMs: TEST_NOW - 1000, playedMs: 0, trackId: 'track-1' }]);
			const service = serviceWith(client, queue);

			await service.syncFromNative();

			expect(calls).toHaveLength(1);
			expect(queue.entries).toHaveLength(1);
			expect(warnSpy).toHaveBeenCalled();
		} finally {
			warnSpy.mockRestore();
		}
	});
});

describe('ScrobbleService with playback reporting and LiveTransport', () => {
	function servers(scrobbleStatuses: Array<number>, pluginAnswers: Array<string>) {
		const requests: Array<string> = [];
		const reportBodies: Array<string> = [];
		const jellyfin = {
			post: (pathOrUrl: string) => {
				requests.push(`post ${pathOrUrl.split('?')[0]}`);
				return Promise.resolve({ headers: {}, statusCode: scrobbleStatuses.shift() ?? 200 });
			},
		} as unknown as IHTTPClient;
		const plugin: HttpTransport = {
			get: () => Promise.reject(new Error('unused')),
			post: (url, body) => {
				requests.push(`post ${url}`);
				reportBodies.push(new TextDecoder().decode(body));
				return Promise.resolve({
					body: new TextEncoder().encode(pluginAnswers.shift() ?? '[]'),
					headers: {},
					statusCode: 200,
				});
			},
			put: () => Promise.reject(new Error('unused')),
		};
		return { jellyfin, plugin, reportBodies, requests };
	}

	async function serviceWith(
		jellyfin: IHTTPClient,
		plugin: HttpTransport,
		queue: FakeQueue,
	): Promise<ScrobbleService> {
		const transport = new LiveTransport(
			'https://demo.jellyfin.local',
			'token-1',
			'user-1',
			jellyfin,
		);
		const store = new InMemoryKeyValueStore();
		await store.storeString('enabled', 'true');
		const playbackReporting = new PlaybackReportingConnection({
			createClient: () =>
				new PlaybackReportingClient(plugin, 'https://demo.jellyfin.local', 'auth', () => true),
			store,
		});
		await playbackReporting.load();
		return new ScrobbleService({
			deliverScrobble: (trackId, playedAtIso) =>
				transport.scrobbleTrackPlayed(trackId, playedAtIso),
			now: () => TEST_NOW,
			queue,
			reportPlay: (trackId, startedAtIso, playDurationSeconds) =>
				playbackReporting.reportPlay(trackId, startedAtIso, playDurationSeconds),
		});
	}

	it('reports the play to the plugin before marking it played', async () => {
		const { jellyfin, plugin, requests } = servers([200], ['[{"Status":"Added"}]']);
		const queue = createQueue([{ playedAtMs: TEST_NOW - 1000, playedMs: 0, trackId: 'track-1' }]);
		const service = await serviceWith(jellyfin, plugin, queue);

		await service.syncFromNative();

		expect(requests).toEqual([
			'post https://demo.jellyfin.local/user_usage_stats/offline_activity',
			'post /UserPlayedItems/track-1',
		]);
		expect(queue.entries).toHaveLength(0);
	});

	it('sends the same play again after a failed scrobble and acks it once it lands', async () => {
		const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const { jellyfin, plugin, reportBodies } = servers(
				[500, 200],
				['[{"Status":"Added"}]', '[{"Status":"Skipped","Message":"Already reported"}]'],
			);
			const queue = createQueue([
				{ playedAtMs: TEST_NOW - 1000, playedMs: 184000, trackId: 'track-1' },
			]);
			const service = await serviceWith(jellyfin, plugin, queue);

			await service.syncFromNative();
			await service.syncFromNative();

			expect(reportBodies).toEqual([
				'[{"Date":"2026-01-14T23:56:55.000Z","ItemId":"track-1","PlayDuration":184}]',
				'[{"Date":"2026-01-14T23:56:55.000Z","ItemId":"track-1","PlayDuration":184}]',
			]);
			expect(queue.entries).toHaveLength(0);
		} finally {
			warnSpy.mockRestore();
		}
	});
});

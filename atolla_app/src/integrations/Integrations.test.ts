import { describe, expect, it } from 'bun:test';
import { InMemoryKeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import type { HttpTransport } from 'atolla_sync/src/api/Transport';
import { AtollaStatsClient } from './atolla-stats/Client';
import { AtollaStatsConnection } from './atolla-stats/Connection';
import { OfflineAtollaStatsTransport } from './atolla-stats/Offline';
import { AudioMuseClient } from './audiomuse/Client';
import { AudioMuseConnection } from './audiomuse/Connection';
import { OfflineAudioMuseTransport } from './audiomuse/Offline';
import { Integrations } from './Integrations';
import { PlaybackReportingClient } from './playback-reporting/Client';
import { PlaybackReportingConnection } from './playback-reporting/Connection';
import { OfflinePlaybackReportingTransport } from './playback-reporting/Offline';

const atollaStatsServer: HttpTransport = {
	get: () =>
		Promise.resolve({
			body: new TextEncoder().encode('{"code":200,"message":"Token valid.","valid":true}'),
			headers: {},
			statusCode: 200,
		}),
	post: () => Promise.reject(new Error('unused')),
	put: () => Promise.reject(new Error('unused')),
};

const audioMuseServer: HttpTransport = {
	get: () =>
		Promise.resolve({
			body: new TextEncoder().encode('{"app_version":"v1.0.0"}'),
			headers: {},
			statusCode: 200,
		}),
	post: () => Promise.reject(new Error('unused')),
	put: () => Promise.reject(new Error('unused')),
};

const jellyfinServer: HttpTransport = {
	get: () => Promise.reject(new Error('unused')),
	post: () =>
		Promise.resolve({
			body: new TextEncoder().encode('[]'),
			headers: {},
			statusCode: 200,
		}),
	put: () => Promise.reject(new Error('unused')),
};

function setup() {
	const atollaStats = new AtollaStatsConnection({
		createClient: (url, token, onUnauthorized) =>
			new AtollaStatsClient(atollaStatsServer, url, token, onUnauthorized),
		showToast: () => {},
		store: new InMemoryKeyValueStore(),
	});
	const audioMuse = new AudioMuseConnection({
		createClient: (url, token) => new AudioMuseClient(audioMuseServer, url, token, () => 'user-1'),
		downloadedTracks: () => [],
		store: new InMemoryKeyValueStore(),
	});
	const playbackReporting = new PlaybackReportingConnection({
		createClient: () =>
			new PlaybackReportingClient(jellyfinServer, 'http://jellyfin.local:8096', 'auth'),
		store: new InMemoryKeyValueStore(),
	});

	return {
		atollaStats,
		audioMuse,
		integrations: new Integrations({
			atollaStats,
			audioMuse,
			playbackReporting,
		}),
		playbackReporting,
	};
}

describe('Integrations', () => {
	describe('transports', () => {
		it('holds the atolla stats client when live', async () => {
			const { atollaStats, integrations } = setup();
			await atollaStats.connect('http://stats.local:9199', 'token-1');

			expect(integrations.transports(true).atollaStats).toBeInstanceOf(AtollaStatsClient);
		});

		it('holds the offline atolla stats transport when not live', async () => {
			const { atollaStats, integrations } = setup();
			await atollaStats.connect('http://stats.local:9199', 'token-1');

			expect(integrations.transports(false).atollaStats).toBeInstanceOf(
				OfflineAtollaStatsTransport,
			);
		});

		it('holds no atolla stats transport while atolla stats is not connected', () => {
			const { integrations } = setup();

			expect(integrations.transports(true).atollaStats).toBeNull();
		});

		it('holds the audiomuse client when live', async () => {
			const { audioMuse, integrations } = setup();
			await audioMuse.connect('http://audiomuse.local:8000', 'token-1');

			expect(integrations.transports(true).audioMuse).toBeInstanceOf(AudioMuseClient);
		});

		it('holds the offline audiomuse transport when not live', async () => {
			const { audioMuse, integrations } = setup();
			await audioMuse.connect('http://audiomuse.local:8000', 'token-1');

			expect(integrations.transports(false).audioMuse).toBeInstanceOf(OfflineAudioMuseTransport);
		});

		it('holds no audiomuse transport while audiomuse is not connected', () => {
			const { integrations } = setup();

			expect(integrations.transports(true).audioMuse).toBeNull();
		});

		it('holds the playback reporting client when live', async () => {
			const { integrations, playbackReporting } = setup();
			await playbackReporting.connect();

			expect(integrations.transports(true).playbackReporting).toBeInstanceOf(
				PlaybackReportingClient,
			);
		});

		it('holds the offline playback reporting transport when not live', async () => {
			const { integrations, playbackReporting } = setup();
			await playbackReporting.connect();

			expect(integrations.transports(false).playbackReporting).toBeInstanceOf(
				OfflinePlaybackReportingTransport,
			);
		});

		it('holds no playback reporting transport while playback reporting is not enabled', () => {
			const { integrations } = setup();

			expect(integrations.transports(true).playbackReporting).toBeNull();
		});
	});

	describe('subscribe', () => {
		it('passes on an atolla stats connection change', async () => {
			const { atollaStats, integrations } = setup();
			let heard = 0;
			integrations.subscribe(() => {
				heard += 1;
			});

			await atollaStats.connect('http://stats.local:9199', 'token-1');

			expect(heard).toBe(1);
		});

		it('passes on an audiomuse connection change', async () => {
			const { audioMuse, integrations } = setup();
			let heard = 0;
			integrations.subscribe(() => {
				heard += 1;
			});

			await audioMuse.connect('http://audiomuse.local:8000', 'token-1');

			expect(heard).toBe(1);
		});

		it('passes on a playback reporting connection change', async () => {
			const { integrations, playbackReporting } = setup();
			let heard = 0;
			integrations.subscribe(() => {
				heard += 1;
			});

			await playbackReporting.connect();

			expect(heard).toBe(1);
		});

		it('stops passing on changes once unsubscribed', async () => {
			const { atollaStats, audioMuse, integrations, playbackReporting } = setup();
			let heard = 0;
			const unsubscribe = integrations.subscribe(() => {
				heard += 1;
			});

			unsubscribe();
			await atollaStats.connect('http://stats.local:9199', 'token-1');
			await audioMuse.connect('http://audiomuse.local:8000', 'token-1');
			await playbackReporting.connect();

			expect(heard).toBe(0);
		});
	});
});

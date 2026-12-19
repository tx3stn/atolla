import { describe, expect, it } from 'bun:test';
import { InMemoryKeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import type { HttpTransport } from 'atolla_sync/src/api/Transport';
import { AudioMuseClient } from './audiomuse/Client';
import { AudioMuseConnection } from './audiomuse/Connection';
import { OfflineAudioMuseTransport } from './audiomuse/Offline';
import { Integrations } from './Integrations';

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

function setup() {
	const audioMuse = new AudioMuseConnection({
		createClient: (url, token) => new AudioMuseClient(audioMuseServer, url, token, () => 'user-1'),
		downloadedTracks: () => [],
		store: new InMemoryKeyValueStore(),
	});

	return {
		audioMuse,
		integrations: new Integrations({
			audioMuse,
		}),
	};
}

describe('Integrations', () => {
	describe('transports', () => {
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
	});

	describe('subscribe', () => {
		it('passes on an audiomuse connection change', async () => {
			const { audioMuse, integrations } = setup();
			let heard = 0;
			integrations.subscribe(() => {
				heard += 1;
			});

			await audioMuse.connect('http://audiomuse.local:8000', 'token-1');

			expect(heard).toBe(1);
		});

		it('stops passing on changes once unsubscribed', async () => {
			const { audioMuse, integrations } = setup();
			let heard = 0;
			const unsubscribe = integrations.subscribe(() => {
				heard += 1;
			});

			unsubscribe();
			await audioMuse.connect('http://audiomuse.local:8000', 'token-1');

			expect(heard).toBe(0);
		});
	});
});

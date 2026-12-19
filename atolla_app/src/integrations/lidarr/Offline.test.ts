import { describe, expect, it } from 'bun:test';
import { InMemoryKeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import { OfflineLidarrTransport } from './Offline';
import type { UpcomingAlbum } from './Upcoming';
import { UpcomingService } from './UpcomingService';

const NOW = new Date(2026, 10, 19, 15, 30);

describe('OfflineLidarrTransport', () => {
	it('answers with the saved upcoming albums that are still to come', async () => {
		const saved: Array<UpcomingAlbum> = [
			{
				artistName: 'Converge',
				id: '1',
				releaseDate: '2026-11-18T00:00:00Z',
				title: 'Jane Doe',
			},
			{
				artistName: 'Converge',
				id: '2',
				releaseDate: '2026-12-05T00:00:00Z',
				title: 'Axe to Fall',
			},
		];
		const store = new InMemoryKeyValueStore();
		await store.storeString('upcoming_v1', JSON.stringify(saved));

		const albums = await new OfflineLidarrTransport(new UpcomingService(store)).upcomingAlbums(NOW);

		expect(albums.map((album) => album.title)).toEqual([
			'Axe to Fall',
		]);
	});
});

import { describe, expect, it } from 'bun:test';
import { InMemoryKeyValueStore, type KeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import { IntegrationErrors } from '../IntegrationErrors';
import type { LidarrTransport } from './Transport';
import type { UpcomingAlbum } from './Upcoming';
import { UpcomingService } from './UpcomingService';

const NOW = new Date(2026, 10, 19, 15, 30);

function upcomingAlbum(overrides: Partial<UpcomingAlbum> = {}): UpcomingAlbum {
	return {
		artistName: 'Converge',
		id: '1',
		releaseDate: '2026-12-05T00:00:00Z',
		title: 'Axe to Fall',
		...overrides,
	};
}

function lidarr(albums: Array<UpcomingAlbum>) {
	const askedFor: Array<Date> = [];
	const transport: LidarrTransport = {
		upcomingAlbums: (now) => {
			askedFor.push(now);
			return Promise.resolve(albums);
		},
	};

	return {
		askedFor,
		transport,
	};
}

function countingStore(failFirstWrite = false) {
	const store = new InMemoryKeyValueStore();
	const writes: Array<string> = [];
	const counting: KeyValueStore = {
		fetchString: (key) => store.fetchString(key),
		storeString: (key, value) => {
			writes.push(value);
			if (failFirstWrite && writes.length === 1) {
				return Promise.reject(new Error('disk full'));
			}
			return store.storeString(key, value);
		},
	};

	return {
		store: counting,
		writes,
	};
}

function unreachableLidarr(): LidarrTransport {
	return {
		upcomingAlbums: () =>
			Promise.reject(IntegrationErrors.UNREACHABLE.withDetail('Error: connection refused')),
	};
}

describe('UpcomingService', () => {
	it('asks lidarr what is coming from now', async () => {
		const { askedFor, transport } = lidarr([]);

		await new UpcomingService(new InMemoryKeyValueStore()).refresh(transport, NOW);

		expect(askedFor).toEqual([
			NOW,
		]);
	});

	it('shows what lidarr has coming', async () => {
		const { transport } = lidarr([
			upcomingAlbum(),
		]);
		const upcoming = new UpcomingService(new InMemoryKeyValueStore());

		await upcoming.refresh(transport, NOW);

		expect(upcoming.albums(NOW).map((album) => album.title)).toEqual([
			'Axe to Fall',
		]);
	});

	it('keeps the list for the next launch', async () => {
		const { transport } = lidarr([
			upcomingAlbum(),
		]);
		const store = new InMemoryKeyValueStore();
		await new UpcomingService(store).refresh(transport, NOW);
		const nextLaunch = new UpcomingService(store);

		await nextLaunch.ensureLoaded();

		expect(nextLaunch.albums(NOW).map((album) => album.title)).toEqual([
			'Axe to Fall',
		]);
	});

	it('saves nothing when lidarr sends the list it already saved', async () => {
		const { transport } = lidarr([
			upcomingAlbum(),
		]);
		const { store, writes } = countingStore();
		const upcoming = new UpcomingService(store);

		await upcoming.refresh(transport, NOW);
		await upcoming.refresh(transport, NOW);

		expect(writes.length).toBe(1);
	});

	it('saves the list again once lidarr sends a different one', async () => {
		const { store, writes } = countingStore();
		const upcoming = new UpcomingService(store);
		await upcoming.refresh(
			lidarr([
				upcomingAlbum(),
			]).transport,
			NOW,
		);

		await upcoming.refresh(
			lidarr([
				upcomingAlbum({
					id: '2',
					title: 'Jane Doe',
				}),
			]).transport,
			NOW,
		);
		const nextLaunch = new UpcomingService(store);
		await nextLaunch.ensureLoaded();

		expect(writes.length).toBe(2);
		expect(nextLaunch.albums(NOW).map((album) => album.title)).toEqual([
			'Jane Doe',
		]);
	});

	it('tries the save again when the last one failed', async () => {
		const { transport } = lidarr([
			upcomingAlbum(),
		]);
		const { store, writes } = countingStore(true);
		const upcoming = new UpcomingService(store);
		await upcoming.refresh(transport, NOW).catch(() => {});

		await upcoming.refresh(transport, NOW);
		const nextLaunch = new UpcomingService(store);
		await nextLaunch.ensureLoaded();

		expect(writes.length).toBe(2);
		expect(nextLaunch.albums(NOW).map((album) => album.title)).toEqual([
			'Axe to Fall',
		]);
	});

	it('leaves out albums released before today', async () => {
		const { transport } = lidarr([
			upcomingAlbum({
				id: '1',
				releaseDate: '2026-11-18T00:00:00Z',
				title: 'Jane Doe',
			}),
			upcomingAlbum({
				id: '2',
				releaseDate: '2026-11-19T00:00:00Z',
				title: 'Axe to Fall',
			}),
		]);
		const upcoming = new UpcomingService(new InMemoryKeyValueStore());

		await upcoming.refresh(transport, NOW);

		expect(upcoming.albums(NOW).map((album) => album.title)).toEqual([
			'Axe to Fall',
		]);
	});

	it('keeps the last list when lidarr cannot be reached', async () => {
		const { transport } = lidarr([
			upcomingAlbum(),
		]);
		const upcoming = new UpcomingService(new InMemoryKeyValueStore());
		await upcoming.refresh(transport, NOW);

		await expect(upcoming.refresh(unreachableLidarr(), NOW)).rejects.toEqual(
			IntegrationErrors.UNREACHABLE.withDetail('Error: connection refused'),
		);
		expect(upcoming.albums(NOW).map((album) => album.title)).toEqual([
			'Axe to Fall',
		]);
	});

	it('keeps the fresh list in memory when it cannot be saved', async () => {
		const { transport } = lidarr([
			upcomingAlbum(),
		]);
		const failure = new Error('disk full');
		const store: KeyValueStore = {
			fetchString: () => Promise.reject(new Error('missing key')),
			storeString: () => Promise.reject(failure),
		};
		const upcoming = new UpcomingService(store);

		await expect(upcoming.refresh(transport, NOW)).rejects.toBe(failure);
		expect(upcoming.albums(NOW).map((album) => album.title)).toEqual([
			'Axe to Fall',
		]);
	});

	it('forgets the list when cleared', async () => {
		const { transport } = lidarr([
			upcomingAlbum(),
		]);
		const store = new InMemoryKeyValueStore();
		const upcoming = new UpcomingService(store);
		await upcoming.refresh(transport, NOW);

		await upcoming.clear();
		const nextLaunch = new UpcomingService(store);
		await nextLaunch.ensureLoaded();

		expect(upcoming.albums(NOW)).toEqual([]);
		expect(nextLaunch.albums(NOW)).toEqual([]);
	});

	it('starts empty when nothing was saved', async () => {
		const upcoming = new UpcomingService(new InMemoryKeyValueStore());

		await upcoming.ensureLoaded();

		expect(upcoming.albums(NOW)).toEqual([]);
	});

	it('starts empty when the saved list cannot be read', async () => {
		const store = new InMemoryKeyValueStore();
		await store.storeString('upcoming_v1', '{not json');
		const upcoming = new UpcomingService(store);

		await upcoming.ensureLoaded();

		expect(upcoming.albums(NOW)).toEqual([]);
	});
});

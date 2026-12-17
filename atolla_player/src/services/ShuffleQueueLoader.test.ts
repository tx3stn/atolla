import { describe, expect, it } from 'bun:test';
import type { Album } from 'atolla_core/src/models/Album';
import type { Track } from 'atolla_core/src/models/Track';
import { PlaybackStore } from '../stores/Playback';
import { SHUFFLE_PAGE_SIZE, ShuffleQueueLoader } from './ShuffleQueueLoader';

function createTrack(id: string): Track {
	return {
		duration: 180,
		id,
		name: `Track ${id}`,
	};
}

function createTracks(count: number, prefix = 't'): Array<Track> {
	return Array.from(
		{
			length: count,
		},
		(_, i) => createTrack(`${prefix}${i + 1}`),
	);
}

async function waitFor(predicate: () => boolean, timeoutMs = 250): Promise<void> {
	const started = Date.now();
	while (!predicate()) {
		if (Date.now() - started > timeoutMs) {
			throw new Error('condition not met before timeout');
		}
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
}

interface MockStore {
	addedTracks: Array<Track>;
	addToQueue(tracks: Array<Track>): void;
	advance(steps?: number): void;
	listeners: Set<() => void>;
	subscribe(listener: () => void): () => void;
	trackIndex: number;
	tracks: Array<Track>;
}

function createMockStore(initialTracks: Array<Track>, initialIndex = 0): MockStore {
	const listeners = new Set<() => void>();
	const addedTracks: Array<Track> = [];

	const store: MockStore = {
		addedTracks,
		addToQueue(tracks) {
			store.tracks = [
				...store.tracks,
				...tracks,
			];
			addedTracks.push(...tracks);
			for (const l of listeners) l();
		},
		advance(steps = 1) {
			store.trackIndex = Math.min(store.trackIndex + steps, store.tracks.length - 1);
			for (const l of listeners) l();
		},
		listeners,
		subscribe(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		trackIndex: initialIndex,
		tracks: [
			...initialTracks,
		],
	};

	return store;
}

describe('ShuffleQueueLoader', () => {
	it('fetches the next page when remaining tracks fall at or below the threshold', async () => {
		const initialTracks = createTracks(11);
		const store = createMockStore(initialTracks, 1);
		const nextPageTracks = createTracks(5, 'p2-');
		let fetchCallCount = 0;

		const loader = new ShuffleQueueLoader(
			store,
			() => {
				fetchCallCount++;
				return Promise.resolve({
					hasMore: false,
					items: nextPageTracks,
				});
			},
			SHUFFLE_PAGE_SIZE,
		);

		loader.start(2, true);
		await waitFor(() => fetchCallCount === 1);

		expect(fetchCallCount).toBe(1);
		expect(store.addedTracks).toEqual(nextPageTracks);
		loader.dispose();
	});

	it('does not fetch when remaining tracks are above the threshold', async () => {
		const initialTracks = createTracks(35);
		const store = createMockStore(initialTracks, 0);
		let fetchCallCount = 0;

		const loader = new ShuffleQueueLoader(
			store,
			() => {
				fetchCallCount++;
				return Promise.resolve({
					hasMore: false,
					items: [],
				});
			},
			SHUFFLE_PAGE_SIZE,
		);

		loader.start(2, true);
		await new Promise((resolve) => setTimeout(resolve, 50));

		expect(fetchCallCount).toBe(0);
		loader.dispose();
	});

	it('does not fetch when remaining tracks are one above the visible window', async () => {
		const store = createMockStore(createTracks(31), 0);
		let fetchCallCount = 0;

		const loader = new ShuffleQueueLoader(
			store,
			() => {
				fetchCallCount++;
				return Promise.resolve({
					hasMore: true,
					items: [],
				});
			},
			SHUFFLE_PAGE_SIZE,
		);

		loader.start(2, true);
		await new Promise((resolve) => setTimeout(resolve, 50));

		expect(fetchCallCount).toBe(0);
		loader.dispose();
	});

	it('fetches when remaining tracks reach the visible window', async () => {
		const store = createMockStore(createTracks(30), 0);
		const nextPageTracks = createTracks(5, 'p2-');
		let fetchCallCount = 0;

		const loader = new ShuffleQueueLoader(
			store,
			() => {
				fetchCallCount++;
				return Promise.resolve({
					hasMore: false,
					items: nextPageTracks,
				});
			},
			SHUFFLE_PAGE_SIZE,
		);

		loader.start(2, true);
		await waitFor(() => fetchCallCount === 1);

		expect(fetchCallCount).toBe(1);
		expect(store.addedTracks).toEqual(nextPageTracks);
		loader.dispose();
	});

	it('does not fetch when hasMore is false', async () => {
		const initialTracks = createTracks(5);
		const store = createMockStore(initialTracks, 0);
		let fetchCallCount = 0;

		const loader = new ShuffleQueueLoader(
			store,
			() => {
				fetchCallCount++;
				return Promise.resolve({
					hasMore: false,
					items: [],
				});
			},
			SHUFFLE_PAGE_SIZE,
		);

		loader.start(2, false);
		await new Promise((resolve) => setTimeout(resolve, 50));

		expect(fetchCallCount).toBe(0);
		loader.dispose();
	});

	it('does not start a second fetch while one is already in progress', async () => {
		const initialTracks = createTracks(5);
		const store = createMockStore(initialTracks, 0);
		let fetchCallCount = 0;
		let resolveFetch!: () => void;

		const loader = new ShuffleQueueLoader(
			store,
			() => {
				fetchCallCount++;
				return new Promise((resolve) => {
					resolveFetch = () =>
						resolve({
							hasMore: false,
							items: [],
						});
				});
			},
			SHUFFLE_PAGE_SIZE,
		);

		loader.start(2, true);
		await waitFor(() => fetchCallCount === 1);

		store.advance();
		store.advance();
		await new Promise((resolve) => setTimeout(resolve, 20));

		expect(fetchCallCount).toBe(1);
		resolveFetch();
		loader.dispose();
	});

	it('passes the correct page number and page size to fetchPage', async () => {
		const initialTracks = createTracks(5);
		const store = createMockStore(initialTracks, 0);
		const calls: Array<{
			page: number;
			pageSize: number;
		}> = [];

		const loader = new ShuffleQueueLoader(
			store,
			(page, pageSize) => {
				calls.push({
					page,
					pageSize,
				});
				return Promise.resolve({
					hasMore: false,
					items: [],
				});
			},
			SHUFFLE_PAGE_SIZE,
		);

		loader.start(2, true);
		await waitFor(() => calls.length === 1);

		expect(calls[0]).toEqual({
			page: 2,
			pageSize: SHUFFLE_PAGE_SIZE,
		});
		loader.dispose();
	});

	it('increments the page number for subsequent fetches', async () => {
		const initialTracks = createTracks(5);
		const store = createMockStore(initialTracks, 0);
		const pages: Array<number> = [];
		let callCount = 0;

		const loader = new ShuffleQueueLoader(
			store,
			(page) => {
				callCount++;
				pages.push(page);
				return Promise.resolve({
					hasMore: callCount < 2,
					items: createTracks(3, `p${page}-`),
				});
			},
			SHUFFLE_PAGE_SIZE,
		);

		loader.start(2, true);
		await waitFor(() => pages.length === 2);

		expect(pages).toEqual([
			2,
			3,
		]);
		loader.dispose();
	});

	it('sets hasMore to false and stops fetching when the last page is received', async () => {
		const initialTracks = createTracks(5);
		const store = createMockStore(initialTracks, 0);
		let fetchCallCount = 0;

		const loader = new ShuffleQueueLoader(
			store,
			() => {
				fetchCallCount++;
				return Promise.resolve({
					hasMore: false,
					items: createTracks(3, 'p-'),
				});
			},
			SHUFFLE_PAGE_SIZE,
		);

		loader.start(2, true);
		await waitFor(() => fetchCallCount === 1);

		store.advance();
		store.advance();
		await new Promise((resolve) => setTimeout(resolve, 50));

		expect(fetchCallCount).toBe(1);
		loader.dispose();
	});

	it('discards stale results after dispose is called', async () => {
		const initialTracks = createTracks(5);
		const store = createMockStore(initialTracks, 0);
		let resolveFetch!: () => void;

		const loader = new ShuffleQueueLoader(
			store,
			() =>
				new Promise((resolve) => {
					resolveFetch = () =>
						resolve({
							hasMore: false,
							items: createTracks(3, 'stale-'),
						});
				}),
			SHUFFLE_PAGE_SIZE,
		);

		loader.start(2, true);
		await new Promise((resolve) => setTimeout(resolve, 20));

		loader.dispose();
		resolveFetch();

		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(store.addedTracks).toHaveLength(0);
	});

	it('does not add empty items to the queue', async () => {
		const initialTracks = createTracks(5);
		const store = createMockStore(initialTracks, 0);

		const loader = new ShuffleQueueLoader(
			store,
			() =>
				Promise.resolve({
					hasMore: false,
					items: [],
				}),
			SHUFFLE_PAGE_SIZE,
		);

		loader.start(2, true);
		await new Promise((resolve) => setTimeout(resolve, 50));

		expect(store.addedTracks).toHaveLength(0);
		loader.dispose();
	});

	it('does not fetch when the queue has been cleared to empty', async () => {
		const initialTracks = createTracks(35);
		const store = createMockStore(initialTracks, 0);
		let fetchCallCount = 0;

		const loader = new ShuffleQueueLoader(
			store,
			() => {
				fetchCallCount++;
				return Promise.resolve({
					hasMore: true,
					items: createTracks(50, 'p2-'),
				});
			},
			SHUFFLE_PAGE_SIZE,
		);

		loader.start(2, true);
		await new Promise((resolve) => setTimeout(resolve, 20));

		store.tracks = [];
		store.trackIndex = 0;
		for (const l of store.listeners) l();

		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(fetchCallCount).toBe(0);
		loader.dispose();
	});

	it('unsubscribes from the store on dispose', () => {
		const initialTracks = createTracks(5);
		const store = createMockStore(initialTracks, 0);

		const loader = new ShuffleQueueLoader(
			store,
			() =>
				Promise.resolve({
					hasMore: true,
					items: [],
				}),
			SHUFFLE_PAGE_SIZE,
		);

		loader.start(2, true);
		expect(store.listeners.size).toBe(1);

		loader.dispose();
		expect(store.listeners.size).toBe(0);
	});

	it('does not re-queue tracks already in the queue when the server returns an overlapping page', async () => {
		const initialTracks = createTracks(11); // t1..t11
		const store = createMockStore(initialTracks, 10); // remaining 1 <= threshold → triggers a fetch
		// Jellyfin reshuffled and handed back a page overlapping the already-queued tracks
		const overlappingPage = [
			createTrack('t8'),
			createTrack('t9'),
			createTrack('t12'),
			createTrack('t13'),
		];

		const loader = new ShuffleQueueLoader(
			store,
			() =>
				Promise.resolve({
					hasMore: false,
					items: overlappingPage,
				}),
			SHUFFLE_PAGE_SIZE,
		);

		loader.start(2, true);
		await waitFor(() => store.addedTracks.length > 0);

		const ids = store.tracks.map((track) => track.id);
		expect(new Set(ids).size).toBe(ids.length);
		expect(store.addedTracks.map((track) => track.id)).toEqual([
			't12',
			't13',
		]); // only the fresh ones
		loader.dispose();
	});

	it('keeps loading past an all-duplicate page until it gets fresh tracks', async () => {
		const initialTracks = createTracks(11); // t1..t11
		const store = createMockStore(initialTracks, 10);
		const freshPage = createTracks(5, 'p3-');
		let call = 0;

		const loader = new ShuffleQueueLoader(
			store,
			() => {
				call += 1;
				// first page is entirely already-queued tracks; second is fresh
				const items =
					call === 1
						? [
								createTrack('t1'),
								createTrack('t2'),
							]
						: freshPage;
				return Promise.resolve({
					hasMore: true,
					items,
				});
			},
			SHUFFLE_PAGE_SIZE,
		);

		loader.start(2, true);
		await waitFor(() => store.addedTracks.length >= freshPage.length);

		expect(call).toBeGreaterThanOrEqual(2); // retried past the all-duplicate page
		expect(store.addedTracks.map((track) => track.id)).toEqual(freshPage.map((track) => track.id));
		loader.dispose();
	});

	it('de-dupes from scratch when restarted for a fresh shuffle', async () => {
		const store = createMockStore(createTracks(5), 0); // t1..t5
		const loader = new ShuffleQueueLoader(
			store,
			() =>
				Promise.resolve({
					hasMore: false,
					items: [
						createTrack('t1'),
						createTrack('x1'),
					],
				}),
			SHUFFLE_PAGE_SIZE,
		);

		// first shuffle seeds the window with t1..t5
		loader.start(2, true);
		await new Promise((resolve) => setTimeout(resolve, 20));

		// a fresh shuffle replaces the queue and restarts the loader
		store.tracks = createTracks(5, 'n'); // n1..n5
		store.addedTracks.length = 0;
		loader.start(2, true);
		await waitFor(() => store.addedTracks.length > 0);

		// t1 belonged only to the previous shuffle's window, so after a fresh start it must be
		// treated as new rather than de-duped away
		expect(store.addedTracks.map((track) => track.id)).toContain('t1');
		// restart must not have left a second live subscription behind
		expect(store.listeners.size).toBe(1);
		loader.dispose();
	});
});

describe('ShuffleQueueLoader with the real PlaybackStore', () => {
	const album: Album = {
		artistId: 'artist-1',
		artistName: 'Test Artist',
		id: 'album-1',
		name: 'Test Album',
	};

	it('stops topping up after a new item replaces the mix queue', async () => {
		const store = new PlaybackStore();
		store.playTracks(createTracks(30, 'mix-'));

		let fetchCount = 0;
		const fetchPage = (page: number) => {
			fetchCount += 1;
			return Promise.resolve({
				hasMore: true,
				items: createTracks(50, `p${page}-`),
			});
		};

		const loader = new ShuffleQueueLoader(store, fetchPage, SHUFFLE_PAGE_SIZE);
		loader.start(2, true);
		store.setQueueFiller(loader);

		await waitFor(() => fetchCount >= 1 && store.tracks.length > 30);
		const fetchCountBefore = fetchCount;

		const albumTracks = createTracks(10, 'album-');
		store.play(albumTracks, album);
		await new Promise((resolve) => setTimeout(resolve, 20));

		expect(store.tracks.map((track) => track.id)).toEqual(albumTracks.map((track) => track.id));
		expect(store.album).toBe(album);
		expect(fetchCount).toBe(fetchCountBefore);

		store.next();
		store.next();
		await new Promise((resolve) => setTimeout(resolve, 20));

		expect(store.tracks).toHaveLength(albumTracks.length);
		expect(fetchCount).toBe(fetchCountBefore);
	});

	it('queues each page with the playlist it came from', async () => {
		const store = new PlaybackStore();
		store.playTracks([
			createTrack('first'),
		]);

		const fetchPage = (page: number) =>
			Promise.resolve(
				page === 2
					? {
							hasMore: true,
							items: [
								createTrack('from-playlist'),
							],
							playlistId: 'playlist-1',
						}
					: {
							hasMore: false,
							items: [
								createTrack('from-album'),
							],
						},
			);

		const loader = new ShuffleQueueLoader(store, fetchPage, SHUFFLE_PAGE_SIZE);
		loader.start(2, true);
		await waitFor(() => store.tracks.length === 3);
		loader.dispose();

		expect(store.tracks.map((_, index) => store.playlistIdAt(index))).toEqual([
			null,
			'playlist-1',
			null,
		]);
	});
});

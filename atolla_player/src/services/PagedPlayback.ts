import type { Track } from 'atolla_core/src/models/Track';
import type { CancelablePromise } from 'valdi_core/src/CancelablePromise';
import { ShuffleQueueLoader } from './ShuffleQueueLoader';
import type { TrackSource } from './TrackSource';

interface PagedPlaybackStore {
	addToQueue(tracks: Array<Track>, playlistIds?: Array<string | null>): void;
	playTracks(tracks: Array<Track>, startIndex: number, playlistIds?: Array<string | null>): void;
	setQueueFiller(
		filler: {
			dispose(): void;
		} | null,
	): void;
	subscribe(listener: () => void): () => void;
	trackIndex: number;
	tracks: Array<Track>;
}

// plays a collection without materialising it: queue the first page straight away, then let a
// paged loader backfill as the queue drains. what has been paged into a view must never bound
// what plays, so callers pass a transport-backed source rather than their rendered tracks
export function startPagedPlayback(
	store: PagedPlaybackStore,
	tracks: TrackSource,
	pageSize: number,
): void {
	tracks(1, pageSize).then(
		(result) => {
			if (result.items.length === 0) {
				return;
			}

			store.playTracks(
				result.items,
				0,
				result.items.map(() => result.playlistId ?? null),
			);

			if (result.hasMore) {
				const loader = new ShuffleQueueLoader(store, tracks, pageSize);
				loader.start(2, true);
				store.setQueueFiller(loader);
			}
		},
		() => {},
	);
}

export function startTopTracksPlayback(
	store: PagedPlaybackStore,
	shownTracks: Array<Track>,
	startIndex: number,
	fetchAllTopTracks: () => CancelablePromise<Array<Track>>,
): void {
	store.playTracks(shownTracks, startIndex);

	let disposed = false;
	const request = fetchAllTopTracks();
	store.setQueueFiller({
		dispose: () => {
			disposed = true;
			request.cancel?.();
		},
	});

	request.then(
		(allTopTracks) => {
			if (disposed) {
				return;
			}

			const shownIds = new Set(shownTracks.map((track) => track.id));
			const remainingTracks = allTopTracks.filter((track) => !shownIds.has(track.id));
			if (remainingTracks.length > 0) {
				store.addToQueue(remainingTracks);
			}
			store.setQueueFiller(null);
		},
		() => {
			if (!disposed) {
				store.setQueueFiller(null);
			}
		},
	);
}

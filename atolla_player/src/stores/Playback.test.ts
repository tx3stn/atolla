import { describe, expect, it } from 'bun:test';
import type { Album } from 'atolla_core/src/models/Album';
import type { Track } from 'atolla_core/src/models/Track';
import { LoopModes, PlaybackStore, PlayheadMoves, shuffleArray } from './Playback';

const album: Album = {
	artistId: 'artist-1',
	artistName: 'Test Artist',
	id: 'album-1',
	name: 'Test Album',
};

const track1: Track = {
	duration: 180,
	id: 'track-1',
	name: 'Track One',
};
const track2: Track = {
	duration: 240,
	id: 'track-2',
	name: 'Track Two',
};
const track3: Track = {
	duration: 300,
	id: 'track-3',
	name: 'Track Three',
};
const tracks = [
	track1,
	track2,
	track3,
];

class InMemoryQueueStore {
	values = new Map<string, string>();
	writeCount = 0;

	fetchString(key: string): Promise<string> {
		const value = this.values.get(key);
		if (value == null) {
			return Promise.reject(new Error('missing key'));
		}
		return Promise.resolve(value);
	}

	storeString(key: string, value: string): Promise<void> {
		this.values.set(key, value);
		this.writeCount += 1;
		return Promise.resolve();
	}
}

interface StringStore {
	fetchString(key: string): Promise<string>;
	storeString(key: string, value: string): Promise<void>;
}

async function attach<T extends StringStore>(
	store: PlaybackStore,
	queue: T,
	progress: InMemoryQueueStore = new InMemoryQueueStore(),
): Promise<InMemoryQueueStore> {
	await store.setPersistence({
		progress,
		queue,
	});
	return progress;
}

// a queue and a checkpoint that agree, i.e. what a healthy shutdown leaves behind
function seedRestore(
	queue: InMemoryQueueStore,
	progress: InMemoryQueueStore,
	trackIndex: number,
	progressSeconds: number,
	trackId: string,
	queueTracks: Array<Track> = [
		track1,
		track2,
		track3,
	],
): void {
	queue.values.set(
		'queue',
		JSON.stringify({
			album,
			artistLogoUrls: queueTracks.map(() => null),
			epoch: 'e1',
			trackIndex,
			tracks: queueTracks,
		}),
	);
	progress.values.set(
		'progress',
		JSON.stringify({
			epoch: 'e1',
			progressSeconds,
			trackId,
		}),
	);
}

function checkpointIn(progress: InMemoryQueueStore): {
	epoch: string;
	progressSeconds: number;
	trackId: string;
} | null {
	const raw = progress.values.get('progress');
	return raw == null ? null : JSON.parse(raw);
}

function queueIn(queue: InMemoryQueueStore): {
	epoch?: string;
	trackIndex: number;
} | null {
	const raw = queue.values.get('queue');
	return raw == null ? null : JSON.parse(raw);
}

function createFiller(): {
	disposed: number;
	dispose: () => void;
} {
	const filler = {
		dispose(): void {
			filler.disposed += 1;
		},
		disposed: 0,
	};
	return filler;
}

describe('PlaybackStore', () => {
	describe('initial state', () => {
		it('starts with no track, album, or playback', () => {
			const store = new PlaybackStore();
			expect(store.track).toBeNull();
			expect(store.album).toBeNull();
			expect(store.isPlaying).toBe(false);
			expect(store.loopMode).toBe('none');
			expect(store.progressSeconds).toBe(0);
			expect(store.trackIndex).toBe(0);
			expect(store.tracks).toEqual([]);
			expect(store.trackArtists).toEqual([]);
		});
	});

	describe('cycleLoopMode()', () => {
		it('cycles from none to queue', () => {
			const store = new PlaybackStore();
			store.cycleLoopMode();
			expect(store.loopMode).toBe('queue');
		});

		it('cycles from queue to track', () => {
			const store = new PlaybackStore();
			store.loopMode = 'queue';
			store.cycleLoopMode();
			expect(store.loopMode as string).toBe('track');
		});

		it('cycles from track to none', () => {
			const store = new PlaybackStore();
			store.loopMode = 'track';
			store.cycleLoopMode();
			expect(store.loopMode as string).toBe('none');
		});

		it('notifies listeners', () => {
			const store = new PlaybackStore();
			let calls = 0;
			store.subscribe(() => calls++);
			store.cycleLoopMode();
			expect(calls).toBe(1);
		});
	});

	describe('play()', () => {
		it('sets tracks, album, and starts playing from index 0 by default', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			expect(store.tracks).toBe(tracks);
			expect(store.album).toBe(album);
			expect(store.track).toBe(track1);
			expect(store.trackIndex).toBe(0);
			expect(store.isPlaying).toBe(true);
			expect(store.progressSeconds).toBe(0);
		});

		it('starts from a given index', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 2);
			expect(store.trackIndex).toBe(2);
			expect(store.track).toBe(track3);
		});

		it('clamps a negative start index to zero', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, -1);
			expect(store.trackIndex).toBe(0);
			expect(store.track).toBe(track1);
		});

		it('clamps a start index beyond track count to the final track', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 999);
			expect(store.trackIndex).toBe(2);
			expect(store.track).toBe(track3);
		});

		it('sanitizes invalid track fields before storing queue', () => {
			const store = new PlaybackStore();
			const unsafeTracks = [
				{
					duration: Number.NaN,
					id: 'track-unsafe',
					name: '',
				} as unknown as Track,
			];

			store.play(unsafeTracks, album);

			expect(store.track?.duration).toBe(0);
			expect(store.track?.name).toBe('Unknown');
		});

		it('clears the artist logos', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			store.setArtistLogoUrl('artist-1', 'https://example.com/logo.png');
			store.play(tracks, album);
			expect(store.trackArtists[0]?.logoUrl).toBeUndefined();
		});

		it('resets progress when called again', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			store.next();
			store.play(tracks, album, 1);
			expect(store.progressSeconds).toBe(0);
		});

		it('replaces a previously longer queue entirely', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			store.play(
				[
					track1,
				],
				album,
			);
			expect(store.tracks).toEqual([
				track1,
			]);
		});

		it('notifies listeners', () => {
			const store = new PlaybackStore();
			let calls = 0;
			store.subscribe(() => calls++);
			store.play(tracks, album);
			expect(calls).toBe(1);
		});
	});

	describe('queue filler', () => {
		it('disposes a registered filler on play()', () => {
			const store = new PlaybackStore();
			const filler = createFiller();
			store.setQueueFiller(filler);
			store.play(tracks, album);
			expect(filler.disposed).toBe(1);
		});

		it('disposes a registered filler on playTracks()', () => {
			const store = new PlaybackStore();
			const filler = createFiller();
			store.setQueueFiller(filler);
			store.playTracks(tracks);
			expect(filler.disposed).toBe(1);
		});

		it('disposes a registered filler on stop()', () => {
			const store = new PlaybackStore();
			const filler = createFiller();
			store.setQueueFiller(filler);
			store.stop();
			expect(filler.disposed).toBe(1);
		});

		it('disposes the previous filler when a new one replaces it', () => {
			const store = new PlaybackStore();
			const first = createFiller();
			const second = createFiller();
			store.setQueueFiller(first);
			store.setQueueFiller(second);
			expect(first.disposed).toBe(1);
			expect(second.disposed).toBe(0);
		});

		it('disposes the current filler when cleared with null', () => {
			const store = new PlaybackStore();
			const filler = createFiller();
			store.setQueueFiller(filler);
			store.setQueueFiller(null);
			expect(filler.disposed).toBe(1);
		});

		it('does not dispose a filler that is re-registered with the same reference', () => {
			const store = new PlaybackStore();
			const filler = createFiller();
			store.setQueueFiller(filler);
			store.setQueueFiller(filler);
			expect(filler.disposed).toBe(0);
		});

		it('disposes the filler before notifying subscribers', () => {
			const store = new PlaybackStore();
			const events: Array<string> = [];
			store.setQueueFiller({
				dispose: () => events.push('dispose'),
			});
			store.subscribe(() => events.push('notify'));
			store.play(tracks, album);
			expect(events).toEqual([
				'dispose',
				'notify',
			]);
		});

		it('keeps the filler alive across non-replacing queue changes', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			const filler = createFiller();
			store.setQueueFiller(filler);

			store.addToQueue([
				track1,
			]);
			store.playNext([
				track2,
			]);
			store.next();
			store.jumpToIndex(0);
			store.shuffle();
			store.moveQueueTrack(0, 1);
			store.removeFromQueueAt(0);

			expect(filler.disposed).toBe(0);
		});
	});

	describe('next()', () => {
		it('advances to the next track', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			store.next();
			expect(store.trackIndex).toBe(1);
			expect(store.track).toBe(track2);
		});

		it('resets progress', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			store.next();
			expect(store.progressSeconds).toBe(0);
		});

		it('clamps at the last track', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 2);
			store.next();
			expect(store.trackIndex).toBe(2);
			expect(store.track).toBe(track3);
		});

		it('notifies listeners', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			let calls = 0;
			store.subscribe(() => calls++);
			store.next();
			expect(calls).toBe(1);
		});

		it('notifies listeners even when already at the last track', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 2);
			let calls = 0;
			store.subscribe(() => calls++);
			store.next();
			expect(store.trackIndex).toBe(2);
			expect(calls).toBe(1);
		});
	});

	describe('advancePastTrackId()', () => {
		it('advances to the track after the finished one', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.advancePastTrackId('track-1', PlayheadMoves.finished);
			expect(store.trackIndex).toBe(1);
			expect(store.progressSeconds).toBe(0);
		});

		it('jumps multiple tracks when several completions were missed', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.advancePastTrackId('track-2', PlayheadMoves.finished);
			expect(store.trackIndex).toBe(2);
			expect(store.progressSeconds).toBe(0);
		});

		it('keeps playing state across the advance', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.advancePastTrackId('track-1', PlayheadMoves.finished);
			expect(store.isPlaying).toBe(true);
		});

		it('ignores a stale completion for a track already passed', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 2);
			store.advancePastTrackId('track-1', PlayheadMoves.finished);
			expect(store.trackIndex).toBe(2);
		});

		it('ignores unknown track ids', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 1);
			store.advancePastTrackId('not-in-queue', PlayheadMoves.finished);
			expect(store.trackIndex).toBe(1);
		});

		it('stops playback when the last track finishes without looping', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 2);
			store.advancePastTrackId('track-3', PlayheadMoves.finished);
			expect(store.trackIndex).toBe(2);
			expect(store.isPlaying).toBe(false);
			expect(store.progressSeconds).toBe(track3.duration);
		});

		it('wraps to the first track when the last finishes under queue loop', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 2);
			store.cycleLoopMode();
			expect(store.loopMode).toBe('queue');
			store.advancePastTrackId('track-3', PlayheadMoves.finished);
			expect(store.trackIndex).toBe(0);
			expect(store.isPlaying).toBe(true);
			expect(store.progressSeconds).toBe(0);
		});

		it('stays on the current track under track loop and resets progress', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 1);
			store.cycleLoopMode();
			store.cycleLoopMode();
			expect(store.loopMode).toBe('track');
			store.updateProgress(100);
			store.advancePastTrackId('track-2', PlayheadMoves.finished);
			expect(store.trackIndex).toBe(1);
			expect(store.progressSeconds).toBe(0);
			expect(store.isPlaying).toBe(true);
		});

		it('does not set a seek target so the native player is left untouched', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.advancePastTrackId('track-1', PlayheadMoves.finished);
			expect(store.seekTarget).toBeNull();
		});

		it('notifies listeners on advance', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			let calls = 0;
			store.subscribe(() => calls++);
			store.advancePastTrackId('track-1', PlayheadMoves.finished);
			expect(calls).toBe(1);
		});
	});

	describe('runBatched()', () => {
		it('coalesces several advances into a single notification on the final track', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			let calls = 0;
			store.subscribe(() => calls++);
			store.runBatched(() => {
				store.advancePastTrackId('track-1', PlayheadMoves.finished);
				store.advancePastTrackId('track-2', PlayheadMoves.finished);
			});
			expect(calls).toBe(1);
			expect(store.trackIndex).toBe(2);
		});

		it('does not notify when nothing inside the batch mutates the store', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			let calls = 0;
			store.subscribe(() => calls++);
			store.runBatched(() => {});
			expect(calls).toBe(0);
		});

		it('coalesces nested batches into a single notification', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			let calls = 0;
			store.subscribe(() => calls++);
			store.runBatched(() => {
				store.advancePastTrackId('track-1', PlayheadMoves.finished);
				store.runBatched(() => {
					store.advancePastTrackId('track-2', PlayheadMoves.finished);
				});
				expect(calls).toBe(0);
			});
			expect(calls).toBe(1);
			expect(store.trackIndex).toBe(2);
		});

		it('flushes a pending notification even when the batch throws', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			let calls = 0;
			store.subscribe(() => calls++);
			expect(() =>
				store.runBatched(() => {
					store.advancePastTrackId('track-1', PlayheadMoves.finished);
					throw new Error('boom');
				}),
			).toThrow('boom');
			expect(calls).toBe(1);
			expect(store.trackIndex).toBe(1);
		});
	});

	describe('setPlaying()', () => {
		it('resumes from a paused state and notifies once', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.playPause();
			expect(store.isPlaying).toBe(false);
			let calls = 0;
			store.subscribe(() => calls++);
			store.setPlaying(true);
			expect(store.isPlaying).toBe(true);
			expect(calls).toBe(1);
		});

		it('is a no-op (no notification) when already in the requested state', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			expect(store.isPlaying).toBe(true);
			let calls = 0;
			store.subscribe(() => calls++);
			store.setPlaying(true);
			expect(calls).toBe(0);
		});

		it('coalesces into the single notification when called inside runBatched', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.playPause();
			let calls = 0;
			store.subscribe(() => calls++);
			store.runBatched(() => {
				store.advancePastTrackId('track-1', PlayheadMoves.finished);
				store.setPlaying(true);
			});
			expect(calls).toBe(1);
			expect(store.isPlaying).toBe(true);
			expect(store.trackIndex).toBe(1);
		});
	});

	describe('jumpToTrackId()', () => {
		it('moves backwards to the named track', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 2);
			store.jumpToTrackId('track-1');
			expect(store.trackIndex).toBe(0);
			expect(store.progressSeconds).toBe(0);
		});

		it('moves forwards to the named track', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.jumpToTrackId('track-3');
			expect(store.trackIndex).toBe(2);
			expect(store.progressSeconds).toBe(0);
		});

		it('restarts progress when jumping to the current track', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 1);
			store.updateProgress(42);
			store.jumpToTrackId('track-2');
			expect(store.trackIndex).toBe(1);
			expect(store.progressSeconds).toBe(0);
		});

		it('keeps the playing state across the jump', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 1);
			store.jumpToTrackId('track-1');
			expect(store.isPlaying).toBe(true);
		});

		it('ignores unknown track ids', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 1);
			store.updateProgress(42);
			store.jumpToTrackId('not-in-queue');
			expect(store.trackIndex).toBe(1);
			expect(store.progressSeconds).toBe(42);
		});

		it('resolves duplicate ids to the occurrence nearest the current track', () => {
			const store = new PlaybackStore();
			store.play(
				[
					track1,
					track2,
					track1,
					track3,
				],
				album,
				3,
			);
			store.jumpToTrackId('track-1');
			expect(store.trackIndex).toBe(2);
		});

		it('does not set a seek target so the native player is left untouched', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 2);
			store.jumpToTrackId('track-1');
			expect(store.seekTarget).toBeNull();
		});

		it('notifies listeners', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 2);
			let calls = 0;
			store.subscribe(() => calls++);
			store.jumpToTrackId('track-1');
			expect(calls).toBe(1);
		});
	});

	describe('reconcileToNativeTrack()', () => {
		it('moves to the named track and adopts the native position', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.reconcileToNativeTrack('track-3', 42, PlayheadMoves.jumped);
			expect(store.trackIndex).toBe(2);
			expect(store.progressSeconds).toBe(42);
		});

		it('clamps the adopted position to the target track duration', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.reconcileToNativeTrack('track-1', 9999, PlayheadMoves.jumped);
			expect(store.progressSeconds).toBe(track1.duration);
		});

		it('does not set a seek target so the native player is left untouched', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.reconcileToNativeTrack('track-2', 30, PlayheadMoves.jumped);
			expect(store.seekTarget).toBeNull();
		});

		it('resolves duplicate ids to the occurrence nearest the current track', () => {
			const store = new PlaybackStore();
			store.play(
				[
					track1,
					track2,
					track1,
					track3,
				],
				album,
				3,
			);
			store.reconcileToNativeTrack('track-1', 10, PlayheadMoves.jumped);
			expect(store.trackIndex).toBe(2);
		});

		it('ignores unknown track ids', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 1);
			store.updateProgress(42);
			store.reconcileToNativeTrack('not-in-queue', 5, PlayheadMoves.jumped);
			expect(store.trackIndex).toBe(1);
			expect(store.progressSeconds).toBe(42);
		});

		it('does not touch the playing state', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.reconcileToNativeTrack('track-3', 12, PlayheadMoves.jumped);
			expect(store.isPlaying).toBe(true);
		});

		it('is a no-op when already on that track at that position', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 1);
			store.updateProgress(30);
			let calls = 0;
			store.subscribe(() => calls++);
			store.reconcileToNativeTrack('track-2', 30, PlayheadMoves.jumped);
			expect(calls).toBe(0);
		});

		it('notifies listeners exactly once on a real change', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			let calls = 0;
			store.subscribe(() => calls++);
			store.reconcileToNativeTrack('track-3', 12, PlayheadMoves.jumped);
			expect(calls).toBe(1);
		});

		it('persists the reconciled track and position', async () => {
			const queueStore = new InMemoryQueueStore();
			const store = new PlaybackStore();
			const progressStore = await attach(store, queueStore);
			store.play(tracks, album, 0);
			const writesBefore = queueStore.writeCount;

			store.reconcileToNativeTrack('track-3', 12, PlayheadMoves.jumped);

			expect(queueStore.writeCount).toBe(writesBefore + 1);
			expect(queueIn(queueStore)?.trackIndex).toBe(2);
			expect(checkpointIn(progressStore)?.progressSeconds).toBe(12);
			expect(checkpointIn(progressStore)?.trackId).toBe('track-3');
		});
	});

	// ShuffleQueueLoader appends 50 tracks per page and never trims, so a long shuffle grows
	// tracks unboundedly; persistQueue used to stringify the whole array on every 5s progress step
	describe('persisted queue window', () => {
		function makeTracks(count: number): Array<Track> {
			return Array.from(
				{
					length: count,
				},
				(_, i) => ({
					duration: 180,
					id: `track-${i}`,
					name: `Track ${i}`,
				}),
			);
		}

		function readPayload(queueStore: InMemoryQueueStore) {
			return JSON.parse(queueStore.values.get('queue') ?? '{}') as {
				logoUrlByArtistId: Record<string, string>;
				trackIndex: number;
				tracks: Array<Track>;
			};
		}

		it('caps the persisted queue and re-bases the index around the current track', async () => {
			const queueStore = new InMemoryQueueStore();
			const store = new PlaybackStore();
			await attach(store, queueStore);
			store.playTracks(makeTracks(250), 200);
			store.setArtistLogoUrl('artist-1', 'http://logo');

			store.persistNow();

			const payload = readPayload(queueStore);
			expect(payload.tracks.length).toBe(100);
			// window is [175, 275) clamped to [150, 250); index 200 → 50
			expect(payload.trackIndex).toBe(50);
			expect(payload.tracks[50]?.id).toBe('track-200');
			expect(payload.logoUrlByArtistId).toEqual({
				'artist-1': 'http://logo',
			});
		});

		it('clamps the window to the tail when the current track is near the end', async () => {
			const queueStore = new InMemoryQueueStore();
			const store = new PlaybackStore();
			await attach(store, queueStore);
			store.playTracks(makeTracks(250), 248);

			store.persistNow();

			const payload = readPayload(queueStore);
			expect(payload.tracks.length).toBe(100);
			// window clamped to [150, 250); index 248 → 98
			expect(payload.trackIndex).toBe(98);
			expect(payload.tracks[98]?.id).toBe('track-248');
		});

		it('persists queues within the cap unchanged', async () => {
			const queueStore = new InMemoryQueueStore();
			const store = new PlaybackStore();
			await attach(store, queueStore);
			store.playTracks(makeTracks(80), 40);

			store.persistNow();

			const payload = readPayload(queueStore);
			expect(payload.tracks.length).toBe(80);
			expect(payload.trackIndex).toBe(40);
		});
	});

	describe('allowBackwardRebuild', () => {
		it('is true after a deliberate previous()', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 2);
			store.advancePastTrackId('track-3', PlayheadMoves.finished); // flips the flag false (engine-follow)
			store.previous();
			expect(store.allowBackwardRebuild).toBe(true);
		});

		it('is true after previousOrRestart() steps back a track', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.reconcileToNativeTrack('track-2', 1, PlayheadMoves.jumped); // engine-follow → flag false, 1s into track 2
			store.previousOrRestart(); // under the 3s threshold and not first track, so it steps back
			expect(store.allowBackwardRebuild).toBe(true);
		});

		it('is true after jumpToIndex()', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 2);
			store.advancePastTrackId('track-3', PlayheadMoves.finished);
			store.jumpToIndex(0);
			expect(store.allowBackwardRebuild).toBe(true);
		});

		it('is true after play()', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			expect(store.allowBackwardRebuild).toBe(true);
		});

		it('is true after next()', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.advancePastTrackId('track-1', PlayheadMoves.finished);
			store.next();
			expect(store.allowBackwardRebuild).toBe(true);
		});

		it('is false after reconcileToNativeTrack() follows the engine', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.reconcileToNativeTrack('track-3', 12, PlayheadMoves.jumped);
			expect(store.allowBackwardRebuild).toBe(false);
		});

		it('is false after advancePastTrackId() follows the engine', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.advancePastTrackId('track-1', PlayheadMoves.finished);
			expect(store.allowBackwardRebuild).toBe(false);
		});

		it('is false after jumpToTrackId() follows the engine', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.jumpToTrackId('track-3');
			expect(store.allowBackwardRebuild).toBe(false);
		});

		it('is false after a restore that followed a live engine', async () => {
			const queueStore = new InMemoryQueueStore();
			const progressStore = new InMemoryQueueStore();
			seedRestore(queueStore, progressStore, 0, 10, 'track-1');

			const store = new PlaybackStore();
			await store.setPersistence({
				currentNativeTrack: () => ({
					positionSeconds: 4,
					trackId: 'track-2',
				}),
				isPlaying: () => true,
				progress: progressStore,
				queue: queueStore,
			});

			expect(store.allowBackwardRebuild).toBe(false);
		});

		// with no engine there is nothing to follow, and the restored position still has to be seeked
		// to — leaving this false suppressed that seek, so a cold start resumed at 0
		it('stays true after a restore with no live engine', async () => {
			const queueStore = new InMemoryQueueStore();
			const progressStore = new InMemoryQueueStore();
			seedRestore(queueStore, progressStore, 1, 10, 'track-2');

			const store = new PlaybackStore();
			await attach(store, queueStore, progressStore);

			expect(store.allowBackwardRebuild).toBe(true);
		});
	});

	describe('previousOrRestart()', () => {
		it('restarts the current track when more than three seconds in', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 1);
			store.updateProgress(10);
			store.previousOrRestart();
			expect(store.trackIndex).toBe(1);
			expect(store.progressSeconds).toBe(0);
			expect(store.seekTarget).toBe(0);
		});

		it('goes to the previous track near the start', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 1);
			store.updateProgress(2);
			store.previousOrRestart();
			expect(store.trackIndex).toBe(0);
			expect(store.progressSeconds).toBe(0);
		});

		it('restarts on the first track even near the start', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.updateProgress(2);
			store.previousOrRestart();
			expect(store.trackIndex).toBe(0);
			expect(store.progressSeconds).toBe(0);
			expect(store.seekTarget).toBe(0);
		});

		it('keeps the playing state', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 1);
			store.updateProgress(10);
			store.previousOrRestart();
			expect(store.isPlaying).toBe(true);
		});
	});

	describe('previous()', () => {
		it('goes back to the previous track', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 1);
			store.previous();
			expect(store.trackIndex).toBe(0);
			expect(store.track).toBe(track1);
		});

		it('resets progress', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 1);
			store.previous();
			expect(store.progressSeconds).toBe(0);
		});

		it('clamps at the first track', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.previous();
			expect(store.trackIndex).toBe(0);
			expect(store.track).toBe(track1);
		});

		it('notifies listeners', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 1);
			let calls = 0;
			store.subscribe(() => calls++);
			store.previous();
			expect(calls).toBe(1);
		});
	});

	describe('playPause()', () => {
		it('toggles isPlaying from true to false', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			store.playPause();
			expect(store.isPlaying).toBe(false);
		});

		it('toggles isPlaying from false to true', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			store.playPause();
			store.playPause();
			expect(store.isPlaying).toBe(true);
		});

		it('notifies listeners', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			let calls = 0;
			store.subscribe(() => calls++);
			store.playPause();
			expect(calls).toBe(1);
		});
	});

	describe('seekTo()', () => {
		it('sets progress to requested second within track duration', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			store.seekTo(42);
			expect(store.progressSeconds).toBe(42);
		});

		it('clamps progress to track duration', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			store.seekTo(999);
			expect(store.progressSeconds).toBe(track1.duration);
		});

		it('clamps progress to zero for negative values', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			store.seekTo(-10);
			expect(store.progressSeconds).toBe(0);
		});
	});

	describe('updateProgress()', () => {
		it('loops the queue from start when mode is queue and final track completes', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 2);
			store.loopMode = 'queue';

			store.updateProgress(track3.duration);

			expect(store.trackIndex).toBe(0);
			expect(store.progressSeconds).toBe(0);
			expect(store.isPlaying).toBe(true);
			expect(store.seekTarget).toBe(0);
		});

		it('restarts current track when mode is track and track completes', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 1);
			store.loopMode = 'track';

			store.updateProgress(track2.duration);

			expect(store.trackIndex).toBe(1);
			expect(store.progressSeconds).toBe(0);
			expect(store.isPlaying).toBe(true);
			expect(store.seekTarget).toBe(0);
		});

		it('advances to next track when completing a mid-queue track', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);

			store.updateProgress(track1.duration);

			expect(store.trackIndex).toBe(1);
			expect(store.progressSeconds).toBe(0);
			expect(store.isPlaying).toBe(true);
		});

		it('stops playback at final track when loop mode is none', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 2);

			store.updateProgress(track3.duration);

			expect(store.trackIndex).toBe(2);
			expect(store.progressSeconds).toBe(track3.duration);
			expect(store.isPlaying).toBe(false);
		});
	});

	describe('skipForward()', () => {
		it('moves progress forward by 10 seconds by default', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			store.seekTo(20);
			store.skipForward();
			expect(store.progressSeconds).toBe(30);
		});

		it('clamps to track duration', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			store.seekTo(track1.duration - 1);
			store.skipForward(10);
			expect(store.progressSeconds).toBe(track1.duration);
		});
	});

	describe('stop()', () => {
		it('clears all playback state', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			store.setArtistLogoUrl('artist-1', 'https://example.com/logo.png');
			store.stop();
			expect(store.track).toBeNull();
			expect(store.album).toBeNull();
			expect(store.tracks).toEqual([]);
			expect(store.isPlaying).toBe(false);
			expect(store.progressSeconds).toBe(0);
			expect(store.trackIndex).toBe(0);
			expect(store.trackArtists).toEqual([]);
		});

		it('notifies listeners', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			let calls = 0;
			store.subscribe(() => calls++);
			store.stop();
			expect(calls).toBe(1);
		});
	});

	describe('setArtistLogoUrl()', () => {
		it('sets the logo for that artist on the current track', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			store.setArtistLogoUrl('artist-1', 'https://example.com/logo.png');
			expect(store.trackArtists[0]?.logoUrl).toBe('https://example.com/logo.png');
		});

		it('shares the logo with a later track by the same artist', () => {
			const store = new PlaybackStore();
			const openingTrack: Track = {
				artistId: 'artist-1',
				duration: 120,
				id: 'track-opening',
				name: 'Opening Track',
			};
			const laterTrack: Track = {
				...openingTrack,
				id: 'track-later',
			};

			store.play(
				[
					openingTrack,
					laterTrack,
				],
				album,
			);
			store.setArtistLogoUrl('artist-1', 'https://example.com/artist-one-logo.png');
			store.updateProgress(openingTrack.duration);

			expect(store.track).toBe(laterTrack);
			expect(store.trackArtists[0]?.logoUrl).toBe('https://example.com/artist-one-logo.png');
		});

		it('does not leak a logo to play-next tracks from a different artist', () => {
			const store = new PlaybackStore();
			const openingTrack: Track = {
				artistId: 'artist-1',
				artistName: 'Artist One',
				duration: 120,
				id: 'track-opening',
				name: 'Opening Track',
			};
			const queuedTrack: Track = {
				artistId: 'artist-2',
				artistName: 'Artist Two',
				duration: 160,
				id: 'track-queued',
				name: 'Queued Track',
			};

			store.play(
				[
					openingTrack,
				],
				album,
			);
			store.setArtistLogoUrl('artist-1', 'https://example.com/artist-one-logo.png');
			store.playNext([
				queuedTrack,
			]);

			store.updateProgress(openingTrack.duration);

			expect(store.track).toBe(queuedTrack);
			expect(store.trackArtists[0]?.logoUrl).toBeUndefined();
		});

		it('does nothing when the queue is empty', () => {
			const store = new PlaybackStore();
			let calls = 0;
			store.subscribe(() => calls++);
			store.setArtistLogoUrl('artist-1', 'https://example.com/logo.png');
			expect(calls).toBe(0);
		});

		it('notifies listeners', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			let calls = 0;
			store.subscribe(() => calls++);
			store.setArtistLogoUrl('artist-1', 'https://example.com/logo.png');
			expect(calls).toBe(1);
		});
	});

	describe('removeFromQueueAt()', () => {
		it('removes the track at the provided index', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);

			store.removeFromQueueAt(2);

			expect(store.tracks).toEqual([
				track1,
				track2,
			]);
			expect(store.trackIndex).toBe(0);
		});

		it('adjusts trackIndex when removing a track before current one', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 2);

			store.removeFromQueueAt(0);

			expect(store.trackIndex).toBe(1);
			expect(store.track).toBe(track3);
		});

		it('stops playback when removing the last remaining track', () => {
			const store = new PlaybackStore();
			store.play(
				[
					track1,
				],
				album,
				0,
			);

			store.removeFromQueueAt(0);

			expect(store.tracks).toEqual([]);
			expect(store.track).toBeNull();
			expect(store.isPlaying).toBe(false);
		});

		it('ignores out of bounds indices', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 1);

			store.removeFromQueueAt(-1);
			store.removeFromQueueAt(10);

			expect(store.tracks).toEqual(tracks);
			expect(store.trackIndex).toBe(1);
		});
	});

	describe('moveQueueTrack()', () => {
		it('moves a track from one index to another', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);

			store.moveQueueTrack(2, 1);

			expect(store.tracks).toEqual([
				track1,
				track3,
				track2,
			]);
		});

		it('moves current track index with the track when current track is moved', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 1);

			store.moveQueueTrack(1, 2);

			expect(store.trackIndex).toBe(2);
			expect(store.track).toBe(track2);
		});

		it('adjusts current track index when another track crosses over it', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 1);

			store.moveQueueTrack(0, 2);

			expect(store.trackIndex).toBe(0);
			expect(store.track).toBe(track2);
		});

		it('ignores out of bounds and no-op moves', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 1);

			store.moveQueueTrack(-1, 0);
			store.moveQueueTrack(0, 99);
			store.moveQueueTrack(1, 1);

			expect(store.tracks).toEqual(tracks);
			expect(store.trackIndex).toBe(1);
		});

		it('notifies listeners', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			let calls = 0;
			store.subscribe(() => calls++);

			store.moveQueueTrack(2, 1);

			expect(calls).toBe(1);
		});
	});

	describe('queueRevision', () => {
		it('advances when the queue is reordered without changing length or index', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			const before = store.queueRevision;

			store.moveQueueTrack(2, 1);

			expect(store.queueRevision).toBeGreaterThan(before);
			expect(store.tracks.length).toBe(tracks.length);
			expect(store.trackIndex).toBe(0);
		});

		it('advances for every queue mutation', () => {
			const store = new PlaybackStore();
			const revisions: Array<number> = [];
			const record = (): void => {
				revisions.push(store.queueRevision);
			};

			store.play(tracks, album, 0);
			record();
			store.playNext([
				{
					duration: 100,
					id: 'track-4',
					name: 'Track Four',
				},
			]);
			record();
			store.addToQueue([
				{
					duration: 120,
					id: 'track-5',
					name: 'Track Five',
				},
			]);
			record();
			store.moveQueueTrack(2, 1);
			record();
			store.shuffle();
			record();
			store.removeFromQueueAt(1);
			record();
			store.playTracks(tracks, 0);
			record();
			store.stop();
			record();

			const ascending = revisions.every(
				(revision, index) => index === 0 || revision > revisions[index - 1],
			);
			expect(ascending).toBe(true);
		});

		it('does not advance on progress-only updates', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			const before = store.queueRevision;

			store.updateProgress(10);
			store.updateProgress(20);

			expect(store.queueRevision).toBe(before);
		});

		it('advances once for a batched reorder and listeners see the final value', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			const before = store.queueRevision;
			const observed: Array<number> = [];
			store.subscribe(() => observed.push(store.queueRevision));

			store.runBatched(() => {
				store.moveQueueTrack(2, 1);
			});

			expect(observed).toEqual([
				before + 1,
			]);
			expect(store.queueRevision).toBe(before + 1);
		});
	});

	describe('playhead moves', () => {
		function playing(): PlaybackStore {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			return store;
		}

		it('records a track the engine finished by itself as finished', () => {
			const store = playing();
			const before = store.playheadRevision;

			store.advancePastTrackId(track1.id, PlayheadMoves.finished);

			expect(store.playheadRevision).toBe(before + 1);
			expect(store.playheadMove).toBe(PlayheadMoves.finished);
		});

		it('records stepping past a failed track as jumped', () => {
			const store = playing();
			const before = store.playheadRevision;

			store.advancePastTrackId(track1.id, PlayheadMoves.jumped);

			expect(store.playheadRevision).toBe(before + 1);
			expect(store.playheadMove).toBe(PlayheadMoves.jumped);
		});

		it('records a repeated track coming round again as finished', () => {
			const store = playing();
			store.setLoopMode(LoopModes.track);
			const before = store.playheadRevision;

			store.advancePastTrackId(track1.id, PlayheadMoves.finished);

			expect(store.playheadRevision).toBe(before + 1);
			expect(store.playheadMove).toBe(PlayheadMoves.finished);
		});

		it('records catching up to an engine that finished a track by itself as finished', () => {
			const store = playing();
			const before = store.playheadRevision;

			store.reconcileToNativeTrack(track2.id, 0.3, PlayheadMoves.finished);

			expect(store.playheadRevision).toBe(before + 1);
			expect(store.playheadMove).toBe(PlayheadMoves.finished);
		});

		it('records progress running past the end of a track as jumped, since it cannot tell why', () => {
			const store = playing();
			const before = store.playheadRevision;

			store.updateProgress(track1.duration);

			expect(store.playheadRevision).toBe(before + 1);
			expect(store.playheadMove).toBe(PlayheadMoves.jumped);
		});

		it('records every move the user makes as jumped', () => {
			const moves: Array<
				[
					string,
					(store: PlaybackStore) => void,
				]
			> = [
				[
					'play',
					(store) => store.play(tracks, album, 1),
				],
				[
					'playTracks',
					(store) => store.playTracks(tracks, 1),
				],
				[
					'next',
					(store) => store.next(),
				],
				[
					'previous',
					(store) => store.previous(),
				],
				[
					'jumpToIndex',
					(store) => store.jumpToIndex(2),
				],
				[
					'jumpToTrackId',
					(store) => store.jumpToTrackId(track3.id),
				],
				[
					'seekTo',
					(store) => store.seekTo(42),
				],
				[
					'removeFromQueueAt the current track',
					(store) => store.removeFromQueueAt(1),
				],
				[
					'stop',
					(store) => store.stop(),
				],
			];

			for (const [name, move] of moves) {
				const store = playing();
				store.advancePastTrackId(track1.id, PlayheadMoves.finished);
				store.previous();
				store.advancePastTrackId(track1.id, PlayheadMoves.finished);
				const before = store.playheadRevision;

				move(store);

				expect({
					move: store.playheadMove,
					name,
				}).toEqual({
					move: PlayheadMoves.jumped,
					name,
				});
				expect(store.playheadRevision).toBe(before + 1);
			}
		});

		it('records a restored queue as jumped', async () => {
			const queue = new InMemoryQueueStore();
			const progress = new InMemoryQueueStore();
			seedRestore(queue, progress, 1, 30, track2.id);
			const store = new PlaybackStore();
			const before = store.playheadRevision;

			await attach(store, queue, progress);

			expect(store.playheadRevision).toBe(before + 1);
			expect(store.playheadMove).toBe(PlayheadMoves.jumped);
		});

		it('does not move for progress within a track or edits around it', () => {
			const store = playing();
			const before = store.playheadRevision;

			store.updateProgress(10);
			store.addToQueue([
				{
					duration: 120,
					id: 'track-5',
					name: 'Track Five',
				},
			]);
			store.moveQueueTrack(2, 1);
			store.removeFromQueueAt(2);
			store.setPlaying(false);

			expect(store.playheadRevision).toBe(before);
		});
	});

	describe('subscribe()', () => {
		it('calls the listener on each state change', () => {
			const store = new PlaybackStore();
			let calls = 0;
			store.subscribe(() => calls++);
			store.play(tracks, album);
			store.next();
			store.playPause();
			expect(calls).toBe(3);
		});

		it('returns an unsubscribe function that stops notifications', () => {
			const store = new PlaybackStore();
			let calls = 0;
			const unsubscribe = store.subscribe(() => calls++);
			store.play(tracks, album);
			unsubscribe();
			store.next();
			store.playPause();
			expect(calls).toBe(1);
		});

		it('supports multiple independent listeners', () => {
			const store = new PlaybackStore();
			let callsA = 0;
			let callsB = 0;
			const unsubA = store.subscribe(() => callsA++);
			store.subscribe(() => callsB++);
			store.play(tracks, album);
			unsubA();
			store.next();
			expect(callsA).toBe(1);
			expect(callsB).toBe(2);
		});
	});

	describe('track getter', () => {
		it('returns null when tracks is empty', () => {
			const store = new PlaybackStore();
			expect(store.track).toBeNull();
		});

		it('returns the track at trackIndex', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 1);
			expect(store.track).toBe(track2);
		});
	});

	describe('nextTrack getter', () => {
		it('returns the track after the current one', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 1);
			expect(store.nextTrack).toBe(track3);
		});

		it('wraps round to the first track at the end of a looping queue', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 2);
			store.setLoopMode(LoopModes.queue);
			expect(store.nextTrack).toBe(track1);
		});

		it('returns null at the end of a queue that does not loop', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 2);
			expect(store.nextTrack).toBeNull();
		});
	});

	describe('playTracks()', () => {
		it('sets tracks and starts playing from index 0 by default', () => {
			const store = new PlaybackStore();
			store.playTracks(tracks);
			expect(store.tracks).toBe(tracks);
			expect(store.trackIndex).toBe(0);
			expect(store.track).toBe(track1);
			expect(store.isPlaying).toBe(true);
			expect(store.progressSeconds).toBe(0);
		});

		it('sets album to null', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			store.playTracks(tracks);
			expect(store.album).toBeNull();
		});

		it('replaces a previously longer queue entirely', () => {
			const store = new PlaybackStore();
			store.playTracks(tracks);
			store.playTracks([
				track1,
			]);
			expect(store.tracks).toEqual([
				track1,
			]);
		});

		it('starts from a given index', () => {
			const store = new PlaybackStore();
			store.playTracks(tracks, 2);
			expect(store.trackIndex).toBe(2);
			expect(store.track).toBe(track3);
		});

		it('clamps a negative start index to zero', () => {
			const store = new PlaybackStore();
			store.playTracks(tracks, -1);
			expect(store.trackIndex).toBe(0);
			expect(store.track).toBe(track1);
		});

		it('clamps a start index beyond track count to the final track', () => {
			const store = new PlaybackStore();
			store.playTracks(tracks, 999);
			expect(store.trackIndex).toBe(2);
			expect(store.track).toBe(track3);
		});

		it('clears the artist logos', () => {
			const store = new PlaybackStore();
			const artistTracks = tracks.map((track) => ({
				...track,
				artistId: 'artist-1',
			}));
			store.playTracks(artistTracks);
			store.setArtistLogoUrl('artist-1', 'https://example.com/logo.png');
			store.playTracks(artistTracks);
			expect(store.trackArtists[0]?.logoUrl).toBeUndefined();
		});

		it('notifies listeners', () => {
			const store = new PlaybackStore();
			let calls = 0;
			store.subscribe(() => calls++);
			store.playTracks(tracks);
			expect(calls).toBe(1);
		});
	});

	describe('addToQueue()', () => {
		it('appends tracks to the end of the queue', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			const extra: Track = {
				duration: 120,
				id: 'track-4',
				name: 'Track Four',
			};
			store.addToQueue([
				extra,
			]);
			expect(store.tracks).toEqual([
				...tracks,
				extra,
			]);
		});

		it('does not change the current track index', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 1);
			const extra: Track = {
				duration: 120,
				id: 'track-4',
				name: 'Track Four',
			};
			store.addToQueue([
				extra,
			]);
			expect(store.trackIndex).toBe(1);
			expect(store.track).toBe(track2);
		});

		it('does not change isPlaying', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			store.playPause();
			store.addToQueue([
				track1,
			]);
			expect(store.isPlaying).toBe(false);
		});

		it('can append multiple tracks at once', () => {
			const store = new PlaybackStore();
			store.play(
				[
					track1,
				],
				album,
			);
			store.addToQueue([
				track2,
				track3,
			]);
			expect(store.tracks).toEqual([
				track1,
				track2,
				track3,
			]);
		});

		it('notifies listeners', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			let calls = 0;
			store.subscribe(() => calls++);
			store.addToQueue([
				track1,
			]);
			expect(calls).toBe(1);
		});
	});

	describe('trackArtists', () => {
		const collaboration: Track = {
			artistId: 'artist-1',
			artistIds: [
				'artist-1',
				'artist-2',
			],
			artistName: 'Artist One',
			artistNames: [
				'Artist One',
				'Artist Two',
			],
			duration: 120,
			id: 'track-collaboration',
			name: 'Collaboration',
		};

		it('is empty when there is no current track', () => {
			const store = new PlaybackStore();
			expect(store.trackArtists).toEqual([]);
		});

		it('lists every artist of the current track in tag order, with their logos', () => {
			const store = new PlaybackStore();
			store.play(
				[
					collaboration,
				],
				album,
			);
			store.setArtistLogoUrl('artist-2', 'https://example.com/artist-two.png');

			expect(store.trackArtists).toEqual([
				{
					id: 'artist-1',
					name: 'Artist One',
				},
				{
					id: 'artist-2',
					logoUrl: 'https://example.com/artist-two.png',
					name: 'Artist Two',
				},
			]);
		});

		it('falls back to the track artist when the track has no artist list', () => {
			const store = new PlaybackStore();
			store.playTracks([
				{
					...track1,
					artistId: 'artist-7',
					artistName: 'Artist Seven',
				},
			]);

			expect(store.trackArtists).toEqual([
				{
					id: 'artist-7',
					name: 'Artist Seven',
				},
			]);
		});

		it('falls back to the album artist id when the track has no artist', () => {
			const store = new PlaybackStore();
			store.play(
				[
					track1,
				],
				album,
			);

			expect(store.trackArtists).toEqual([
				{
					id: album.artistId,
					name: '',
				},
			]);
		});

		it('returns the same list until the track or a logo changes', () => {
			const store = new PlaybackStore();
			store.play(
				[
					collaboration,
					track2,
				],
				album,
			);
			const initial = store.trackArtists;
			expect(store.trackArtists).toBe(initial);

			store.setArtistLogoUrl('artist-1', 'https://example.com/artist-one.png');
			const withLogo = store.trackArtists;
			expect(withLogo).not.toBe(initial);
			expect(store.trackArtists).toBe(withLogo);

			store.updateProgress(collaboration.duration);
			expect(store.trackArtists).not.toBe(withLogo);
		});
	});

	describe('unresolvedArtistLogoIds', () => {
		const artistTrack: Track = {
			artistId: 'artist-7',
			duration: 120,
			id: 'track-artist-7',
			name: 'Artist Seven Track',
		};

		it('is empty when there is no current track', () => {
			const store = new PlaybackStore();
			expect(store.unresolvedArtistLogoIds).toEqual([]);
		});

		it('lists the current track artists that have no logo', () => {
			const store = new PlaybackStore();
			store.addToQueue([
				{
					...artistTrack,
					artistIds: [
						'artist-7',
						'artist-8',
					],
					artistNames: [
						'Artist Seven',
						'Artist Eight',
					],
				},
			]);
			store.setArtistLogoUrl('artist-7', 'https://example.com/logo.png');

			expect(store.unresolvedArtistLogoIds).toEqual([
				'artist-8',
			]);
		});

		it('is empty once every artist of the current track has a logo', () => {
			const store = new PlaybackStore();
			store.addToQueue([
				artistTrack,
			]);
			store.setArtistLogoUrl('artist-7', 'https://example.com/logo.png');
			expect(store.unresolvedArtistLogoIds).toEqual([]);
		});

		it('falls back to the album artist id when the track has none', () => {
			const store = new PlaybackStore();
			store.play(
				[
					track1,
				],
				album,
			);
			expect(store.unresolvedArtistLogoIds).toEqual([
				album.artistId,
			]);
		});

		it('leaves out an artist with no id', () => {
			const store = new PlaybackStore();
			store.playTracks([
				{
					...track1,
					artistName: 'Name Only',
				},
			]);
			expect(store.unresolvedArtistLogoIds).toEqual([]);
		});

		it('tracks the artist of a queued track once it becomes current', () => {
			const store = new PlaybackStore();
			const opening: Track = {
				artistId: 'artist-1',
				duration: 10,
				id: 'opening',
				name: 'Opening',
			};
			store.play(
				[
					opening,
				],
				album,
			);
			store.setArtistLogoUrl('artist-1', 'https://example.com/artist-one.png');
			store.addToQueue([
				artistTrack,
			]);

			expect(store.unresolvedArtistLogoIds).toEqual([]);

			store.updateProgress(opening.duration);

			expect(store.track).toBe(artistTrack);
			expect(store.unresolvedArtistLogoIds).toEqual([
				'artist-7',
			]);
		});
	});

	describe('playNext()', () => {
		it('inserts tracks immediately after the current track', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			const extra: Track = {
				duration: 120,
				id: 'track-4',
				name: 'Track Four',
			};
			store.playNext([
				extra,
			]);
			expect(store.tracks).toEqual([
				track1,
				extra,
				track2,
				track3,
			]);
		});

		it('does not change the current track index', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 1);
			store.playNext([
				track1,
			]);
			expect(store.trackIndex).toBe(1);
			expect(store.track).toBe(track2);
		});

		it('inserts multiple tracks in order after current', () => {
			const store = new PlaybackStore();
			const extra1: Track = {
				duration: 120,
				id: 'track-4',
				name: 'Track Four',
			};
			const extra2: Track = {
				duration: 120,
				id: 'track-5',
				name: 'Track Five',
			};
			store.play(
				[
					track1,
					track3,
				],
				album,
				0,
			);
			store.playNext([
				extra1,
				extra2,
			]);
			expect(store.tracks).toEqual([
				track1,
				extra1,
				extra2,
				track3,
			]);
		});

		it('inserts at end when on the last track', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 2);
			const extra: Track = {
				duration: 120,
				id: 'track-4',
				name: 'Track Four',
			};
			store.playNext([
				extra,
			]);
			expect(store.tracks).toEqual([
				...tracks,
				extra,
			]);
		});

		it('notifies listeners', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			let calls = 0;
			store.subscribe(() => calls++);
			store.playNext([
				track1,
			]);
			expect(calls).toBe(1);
		});

		it('starts playback when the queue is empty', () => {
			const store = new PlaybackStore();
			store.playNext([
				track1,
			]);
			expect(store.tracks).toEqual([
				track1,
			]);
			expect(store.trackIndex).toBe(0);
			expect(store.track).toBe(track1);
			expect(store.isPlaying).toBe(true);
		});

		it('plays the first track when the queue is empty and several are added', () => {
			const store = new PlaybackStore();
			store.playNext([
				track1,
				track2,
			]);
			expect(store.tracks).toEqual([
				track1,
				track2,
			]);
			expect(store.track).toBe(track1);
			expect(store.isPlaying).toBe(true);
		});

		it('does not start playback when adding to a non-empty queue', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			store.playPause();
			store.playNext([
				track1,
			]);
			expect(store.isPlaying).toBe(false);
		});

		it('inserts ahead of tracks already queued up next', () => {
			const store = new PlaybackStore();
			const queued1: Track = {
				duration: 120,
				id: 'track-4',
				name: 'Track Four',
			};
			const queued2: Track = {
				duration: 130,
				id: 'track-5',
				name: 'Track Five',
			};
			const jumper: Track = {
				duration: 140,
				id: 'track-6',
				name: 'Track Six',
			};
			store.play(tracks, album, 0);
			store.addToUpNext([
				queued1,
			]);
			store.addToUpNext([
				queued2,
			]);
			store.playNext([
				jumper,
			]);
			expect(store.tracks).toEqual([
				track1,
				jumper,
				queued1,
				queued2,
				track2,
				track3,
			]);
		});

		it('joins the up next block so a later addition lands behind it', () => {
			const store = new PlaybackStore();
			const jumper: Track = {
				duration: 120,
				id: 'track-4',
				name: 'Track Four',
			};
			const queued: Track = {
				duration: 130,
				id: 'track-5',
				name: 'Track Five',
			};
			store.play(tracks, album, 0);
			store.playNext([
				jumper,
			]);
			store.addToUpNext([
				queued,
			]);
			expect(store.tracks).toEqual([
				track1,
				jumper,
				queued,
				track2,
				track3,
			]);
		});
	});

	describe('addToUpNext()', () => {
		const extra1: Track = {
			duration: 120,
			id: 'track-4',
			name: 'Track Four',
		};
		const extra2: Track = {
			duration: 130,
			id: 'track-5',
			name: 'Track Five',
		};
		const extra3: Track = {
			duration: 140,
			id: 'track-6',
			name: 'Track Six',
		};

		it('inserts immediately after the current track when nothing is queued up next', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.addToUpNext([
				extra1,
			]);
			expect(store.tracks).toEqual([
				track1,
				extra1,
				track2,
				track3,
			]);
		});

		it('appends behind tracks already queued up next', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.addToUpNext([
				extra1,
			]);
			store.addToUpNext([
				extra2,
			]);
			expect(store.tracks).toEqual([
				track1,
				extra1,
				extra2,
				track2,
				track3,
			]);
		});

		it('inserts multiple tracks in order', () => {
			const store = new PlaybackStore();
			store.play(
				[
					track1,
					track3,
				],
				album,
				0,
			);
			store.addToUpNext([
				extra1,
				extra2,
			]);
			expect(store.tracks).toEqual([
				track1,
				extra1,
				extra2,
				track3,
			]);
		});

		it('does not change the current track index', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 1);
			store.addToUpNext([
				extra1,
			]);
			expect(store.trackIndex).toBe(1);
			expect(store.track).toBe(track2);
		});

		it('starts playback when the queue is empty', () => {
			const store = new PlaybackStore();
			store.addToUpNext([
				extra1,
			]);
			expect(store.tracks).toEqual([
				extra1,
			]);
			expect(store.track).toBe(extra1);
			expect(store.isPlaying).toBe(true);
		});

		it('notifies listeners', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			let calls = 0;
			store.subscribe(() => calls++);
			store.addToUpNext([
				extra1,
			]);
			expect(calls).toBe(1);
		});

		it('starts a fresh block once the previous one has played out', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.addToUpNext([
				extra1,
			]);

			store.updateProgress(track1.duration);
			store.updateProgress(extra1.duration);
			expect(store.track).toBe(track2);

			store.addToUpNext([
				extra2,
			]);
			expect(store.tracks).toEqual([
				track1,
				extra1,
				track2,
				extra2,
				track3,
			]);
		});

		it('keeps the block when stepping back to an earlier track', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 1);
			store.addToUpNext([
				extra1,
			]);
			expect(store.tracks).toEqual([
				track1,
				track2,
				extra1,
				track3,
			]);

			store.previous();
			store.addToUpNext([
				extra2,
			]);

			expect(store.track).toBe(track1);
			expect(store.tracks).toEqual([
				track1,
				track2,
				extra1,
				extra2,
				track3,
			]);
		});

		it('clears the block when a queue loop wraps back to the start', () => {
			const store = new PlaybackStore();
			store.play(
				[
					track1,
					track2,
				],
				album,
				0,
			);
			store.loopMode = 'queue';
			store.addToUpNext([
				extra1,
			]);
			expect(store.tracks).toEqual([
				track1,
				extra1,
				track2,
			]);

			store.updateProgress(track1.duration);
			store.updateProgress(extra1.duration);
			store.updateProgress(track2.duration);
			expect(store.trackIndex).toBe(0);

			store.addToUpNext([
				extra2,
			]);
			expect(store.tracks).toEqual([
				track1,
				extra2,
				extra1,
				track2,
			]);
		});

		it('clears the block when the queue tail is shuffled', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.addToUpNext([
				extra1,
			]);
			store.shuffle();

			store.addToUpNext([
				extra2,
			]);

			expect(store.tracks[store.trackIndex + 1]).toBe(extra2);
		});

		it('keeps the rest of the block after one of its tracks is removed', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.addToUpNext([
				extra1,
			]);
			store.addToUpNext([
				extra2,
			]);
			store.removeFromQueueAt(1);
			expect(store.tracks).toEqual([
				track1,
				extra2,
				track2,
				track3,
			]);

			store.addToUpNext([
				extra3,
			]);
			expect(store.tracks).toEqual([
				track1,
				extra2,
				extra3,
				track2,
				track3,
			]);
		});
	});

	describe('up next and queue reordering', () => {
		const extra1: Track = {
			duration: 120,
			id: 'track-4',
			name: 'Track Four',
		};
		const extra2: Track = {
			duration: 130,
			id: 'track-5',
			name: 'Track Five',
		};
		const extra3: Track = {
			duration: 140,
			id: 'track-6',
			name: 'Track Six',
		};

		it('adds a queue track dragged into the block to it', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.addToUpNext([
				extra1,
			]);
			expect(store.tracks).toEqual([
				track1,
				extra1,
				track2,
				track3,
			]);

			store.moveQueueTrack(3, 1);
			expect(store.tracks).toEqual([
				track1,
				track3,
				extra1,
				track2,
			]);

			store.addToUpNext([
				extra2,
			]);
			expect(store.tracks).toEqual([
				track1,
				track3,
				extra1,
				extra2,
				track2,
			]);
		});

		it('drops a block track from it when dragged below the block', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.addToUpNext([
				extra1,
			]);
			store.addToUpNext([
				extra2,
			]);
			expect(store.tracks).toEqual([
				track1,
				extra1,
				extra2,
				track2,
				track3,
			]);

			store.moveQueueTrack(2, 4);
			expect(store.tracks).toEqual([
				track1,
				extra1,
				track2,
				track3,
				extra2,
			]);

			store.addToUpNext([
				extra3,
			]);
			expect(store.tracks).toEqual([
				track1,
				extra1,
				extra3,
				track2,
				track3,
				extra2,
			]);
		});

		it('leaves a track dropped immediately below the block outside it', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.addToUpNext([
				extra1,
			]);
			expect(store.tracks).toEqual([
				track1,
				extra1,
				track2,
				track3,
			]);

			store.moveQueueTrack(3, 2);
			expect(store.tracks).toEqual([
				track1,
				extra1,
				track3,
				track2,
			]);

			store.addToUpNext([
				extra2,
			]);
			expect(store.tracks).toEqual([
				track1,
				extra1,
				extra2,
				track3,
				track2,
			]);
		});
	});

	describe('playlist ids', () => {
		const extra1: Track = {
			duration: 120,
			id: 'track-4',
			name: 'Track Four',
		};
		const extra2: Track = {
			duration: 130,
			id: 'track-5',
			name: 'Track Five',
		};

		function playlistIds(store: PlaybackStore): Array<string | null> {
			return store.tracks.map((_, index) => store.playlistIdAt(index));
		}

		it('records the playlist each track was played from', () => {
			const store = new PlaybackStore();
			store.playTracks(tracks, 0, [
				'playlist-1',
				null,
				'playlist-2',
			]);
			expect(playlistIds(store)).toEqual([
				'playlist-1',
				null,
				'playlist-2',
			]);
		});

		it('gives tracks queued without a playlist none', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.addToQueue([
				extra1,
			]);
			store.playNext([
				extra2,
			]);
			expect(playlistIds(store)).toEqual([
				null,
				null,
				null,
				null,
				null,
			]);
		});

		it('appends the playlist ids of tracks added to the queue', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.addToQueue(
				[
					extra1,
					extra2,
				],
				[
					'playlist-1',
					'playlist-1',
				],
			);
			expect(playlistIds(store)).toEqual([
				null,
				null,
				null,
				'playlist-1',
				'playlist-1',
			]);
		});

		it('inserts the playlist ids of tracks added to up next', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.addToUpNext(
				[
					extra1,
				],
				[
					'playlist-1',
				],
			);
			store.addToUpNext(
				[
					extra2,
				],
				[
					'playlist-2',
				],
			);
			expect(store.tracks).toEqual([
				track1,
				extra1,
				extra2,
				track2,
				track3,
			]);
			expect(playlistIds(store)).toEqual([
				null,
				'playlist-1',
				'playlist-2',
				null,
				null,
			]);
		});

		it('inserts the playlist ids of tracks played next', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.playNext(
				[
					extra1,
				],
				[
					'playlist-1',
				],
			);
			expect(store.tracks).toEqual([
				track1,
				extra1,
				track2,
				track3,
			]);
			expect(playlistIds(store)).toEqual([
				null,
				'playlist-1',
				null,
				null,
			]);
		});

		it('keeps the playlist ids when up next starts an empty queue', () => {
			const store = new PlaybackStore();
			store.addToUpNext(
				[
					extra1,
				],
				[
					'playlist-1',
				],
			);
			expect(playlistIds(store)).toEqual([
				'playlist-1',
			]);
		});

		it('moves a playlist id with its track', () => {
			const store = new PlaybackStore();
			store.playTracks(tracks, 0, [
				'playlist-1',
				null,
				null,
			]);
			store.moveQueueTrack(0, 2);
			expect(store.tracks).toEqual([
				track2,
				track3,
				track1,
			]);
			expect(playlistIds(store)).toEqual([
				null,
				null,
				'playlist-1',
			]);
		});

		it('drops the playlist id of a removed track', () => {
			const store = new PlaybackStore();
			store.playTracks(tracks, 0, [
				null,
				'playlist-1',
				'playlist-2',
			]);
			store.removeFromQueueAt(1);
			expect(playlistIds(store)).toEqual([
				null,
				'playlist-2',
			]);
		});

		it('shuffles each playlist id with its track', () => {
			const store = new PlaybackStore();
			const queued = [
				track1,
				track2,
				track3,
				extra1,
				extra2,
			];
			const playedFrom: Record<string, string> = {};
			for (const track of queued) {
				playedFrom[track.id] = `playlist-${track.id}`;
			}
			store.playTracks(
				queued,
				0,
				queued.map((track) => playedFrom[track.id]),
			);

			store.shuffle();

			expect(playlistIds(store)).toEqual(store.tracks.map((track) => playedFrom[track.id]));
		});

		it('clears the playlist ids when playback stops', () => {
			const store = new PlaybackStore();
			store.playTracks(tracks, 0, [
				'playlist-1',
				'playlist-1',
				'playlist-1',
			]);
			store.stop();
			store.addToQueue([
				extra1,
			]);
			expect(playlistIds(store)).toEqual([
				null,
			]);
		});

		it('restores the playlist ids saved with the queue', async () => {
			const queueStore = new InMemoryQueueStore();
			const first = new PlaybackStore();
			await attach(first, queueStore);
			first.playTracks(tracks, 1, [
				'playlist-1',
				null,
				'playlist-2',
			]);

			const restored = new PlaybackStore();
			await attach(restored, queueStore);

			expect(playlistIds(restored)).toEqual([
				'playlist-1',
				null,
				'playlist-2',
			]);
		});

		it('restores a queue saved without playlist ids with none', async () => {
			const queueStore = new InMemoryQueueStore();
			const progressStore = new InMemoryQueueStore();
			seedRestore(queueStore, progressStore, 0, 0, 'track-1');

			const store = new PlaybackStore();
			await attach(store, queueStore, progressStore);

			expect(playlistIds(store)).toEqual([
				null,
				null,
				null,
			]);
		});

		it('saves the playlist ids for the part of the queue it keeps', async () => {
			const queueStore = new InMemoryQueueStore();
			const store = new PlaybackStore();
			await attach(store, queueStore);
			const queued = Array.from(
				{
					length: 250,
				},
				(_, index) => ({
					duration: 180,
					id: `track-${index}`,
					name: `Track ${index}`,
				}),
			);
			store.playTracks(
				queued,
				200,
				queued.map((track) => `playlist-${track.id}`),
			);

			const payload = JSON.parse(queueStore.values.get('queue') ?? '{}') as {
				playlistIds: Array<string | null>;
				tracks: Array<Track>;
			};
			expect(payload.playlistIds).toEqual(payload.tracks.map((track) => `playlist-${track.id}`));
		});
	});

	describe('shuffleArray()', () => {
		it('returns a new array with the same elements', () => {
			const arr = [
				1,
				2,
				3,
				4,
				5,
			];
			const result = shuffleArray(arr);
			expect(result).toHaveLength(arr.length);
			expect(result).toEqual(expect.arrayContaining(arr));
		});

		it('does not mutate the original array', () => {
			const arr = [
				1,
				2,
				3,
				4,
				5,
			];
			const copy = [
				...arr,
			];
			shuffleArray(arr);
			expect(arr).toEqual(copy);
		});

		it('returns a new array reference', () => {
			const arr = [
				1,
				2,
				3,
			];
			expect(shuffleArray(arr)).not.toBe(arr);
		});
	});

	describe('shuffle()', () => {
		it('shuffles tracks after the current index', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 0);
			store.shuffle();
			expect(store.tracks[0]).toBe(track1);
			expect(store.tracks).toHaveLength(3);
			expect(store.tracks).toEqual(
				expect.arrayContaining([
					track1,
					track2,
					track3,
				]),
			);
		});

		it('keeps the current track at the current index', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 1);
			store.shuffle();
			expect(store.track).toBe(track2);
			expect(store.trackIndex).toBe(1);
		});

		it('does not change isPlaying', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			store.shuffle();
			expect(store.isPlaying).toBe(true);
		});

		it('is a no-op when there are no tracks after the current', () => {
			const store = new PlaybackStore();
			store.play(tracks, album, 2);
			store.shuffle();
			expect(store.tracks).toEqual(tracks);
		});

		it('is a no-op when the queue is empty', () => {
			const store = new PlaybackStore();
			store.shuffle();
			expect(store.tracks).toEqual([]);
		});

		it('notifies listeners', () => {
			const store = new PlaybackStore();
			store.play(tracks, album);
			let calls = 0;
			store.subscribe(() => calls++);
			store.shuffle();
			expect(calls).toBe(1);
		});
	});

	describe('queue cache', () => {
		it('persists queue updates when a queue store is set', async () => {
			const queueStore = new InMemoryQueueStore();
			const store = new PlaybackStore();

			const progressStore = await attach(store, queueStore);
			store.playTracks(
				[
					track1,
					track2,
				],
				1,
			);

			const raw = queueStore.values.get('queue');
			expect(raw).toBeDefined();
			expect(raw).not.toBeNull();

			const payload = JSON.parse(raw ?? '{}') as {
				trackIndex: number;
				tracks: Array<Track>;
			};
			expect(payload.trackIndex).toBe(1);
			expect(payload.tracks).toEqual([
				track1,
				track2,
			]);
			expect(checkpointIn(progressStore)?.progressSeconds).toBe(0);
		});

		it('restores the logos saved by artist id', async () => {
			const queueStore = new InMemoryQueueStore();
			queueStore.values.set(
				'queue',
				JSON.stringify({
					album,
					epoch: 'e1',
					logoUrlByArtistId: {
						'artist-1': 'https://example.com/artist-one.png',
					},
					trackIndex: 0,
					tracks: [
						track1,
					],
				}),
			);

			const store = new PlaybackStore();
			await attach(store, queueStore);

			expect(store.trackArtists).toEqual([
				{
					id: 'artist-1',
					logoUrl: 'https://example.com/artist-one.png',
					name: '',
				},
			]);
		});

		it('restores a queue saved with per-slot logos, without the logos', async () => {
			const queueStore = new InMemoryQueueStore();
			queueStore.values.set(
				'queue',
				JSON.stringify({
					album,
					artistLogoUrls: [
						'https://example.com/artist-one.png',
					],
					epoch: 'e1',
					trackIndex: 0,
					tracks: [
						track1,
					],
				}),
			);

			const store = new PlaybackStore();
			await attach(store, queueStore);

			expect(store.tracks).toEqual([
				track1,
			]);
			expect(store.trackArtists[0]?.logoUrl).toBeUndefined();
		});

		it('restores queue state from cache', async () => {
			const queueStore = new InMemoryQueueStore();
			const progressStore = new InMemoryQueueStore();
			queueStore.values.set(
				'queue',
				JSON.stringify({
					album,
					artistLogoUrls: [
						'logo-1',
						null,
					],
					epoch: 'e1',
					trackIndex: 1,
					tracks: [
						track1,
						track2,
					],
				}),
			);
			progressStore.values.set(
				'progress',
				JSON.stringify({
					epoch: 'e1',
					progressSeconds: 33,
					trackId: 'track-2',
				}),
			);

			const store = new PlaybackStore();
			await attach(store, queueStore, progressStore);

			expect(store.tracks).toEqual([
				track1,
				track2,
			]);
			expect(store.trackIndex).toBe(1);
			expect(store.track).toEqual(track2);
			expect(store.trackArtists[0]?.logoUrl).toBeUndefined();
			expect(store.progressSeconds).toBe(33);
			expect(store.isPlaying).toBe(false);
		});

		it('clamps restored progress to the active track duration', async () => {
			const queueStore = new InMemoryQueueStore();
			const progressStore = new InMemoryQueueStore();
			seedRestore(queueStore, progressStore, 0, 999, 'track-1', [
				track1,
			]);

			const store = new PlaybackStore();
			await attach(store, queueStore, progressStore);

			expect(store.progressSeconds).toBe(track1.duration);
		});

		it('supports restoring legacy queue payloads without progress', async () => {
			const queueStore = new InMemoryQueueStore();
			queueStore.values.set(
				'queue',
				JSON.stringify({
					album,
					artistLogoUrls: [
						'logo-1',
						null,
					],
					trackIndex: 1,
					tracks: [
						track1,
						track2,
					],
				}),
			);

			const store = new PlaybackStore();
			await attach(store, queueStore);

			expect(store.track).toEqual(track2);
			expect(store.progressSeconds).toBe(0);
		});

		it('restores the up next block from cache', async () => {
			const extra1: Track = {
				duration: 120,
				id: 'track-4',
				name: 'Track Four',
			};
			const extra2: Track = {
				duration: 130,
				id: 'track-5',
				name: 'Track Five',
			};
			const queueStore = new InMemoryQueueStore();

			const store = new PlaybackStore();
			await attach(store, queueStore);
			store.play(tracks, album, 0);
			store.addToUpNext([
				extra1,
			]);

			const restored = new PlaybackStore();
			await attach(restored, queueStore);
			restored.addToUpNext([
				extra2,
			]);

			expect(restored.tracks).toEqual([
				track1,
				extra1,
				extra2,
				track2,
				track3,
			]);
		});

		it('restores a legacy queue payload as having no up next block', async () => {
			const extra: Track = {
				duration: 120,
				id: 'track-4',
				name: 'Track Four',
			};
			const queueStore = new InMemoryQueueStore();
			queueStore.values.set(
				'queue',
				JSON.stringify({
					album,
					artistLogoUrls: [
						null,
						null,
						null,
					],
					epoch: 'e1',
					trackIndex: 0,
					tracks,
				}),
			);

			const store = new PlaybackStore();
			await attach(store, queueStore);
			store.addToUpNext([
				extra,
			]);

			expect(store.tracks).toEqual([
				track1,
				extra,
				track2,
				track3,
			]);
		});

		it('checkpoints progress every five seconds while playing', async () => {
			const queueStore = new InMemoryQueueStore();
			const store = new PlaybackStore();

			const progressStore = await attach(store, queueStore);
			store.playTracks([
				track1,
			]);
			const queueWrites = queueStore.writeCount;
			const progressWrites = progressStore.writeCount;

			store.updateProgress(1);
			store.updateProgress(3);
			store.updateProgress(4.9);
			expect(progressStore.writeCount).toBe(progressWrites);

			store.updateProgress(5);
			expect(progressStore.writeCount).toBe(progressWrites + 1);

			store.updateProgress(9);
			expect(progressStore.writeCount).toBe(progressWrites + 1);

			store.updateProgress(10);
			expect(progressStore.writeCount).toBe(progressWrites + 2);

			// the whole point: checkpoints never touch the queue payload
			expect(queueStore.writeCount).toBe(queueWrites);
		});

		it('checkpoints a seek immediately while debouncing the queue write', async () => {
			const queueStore = new InMemoryQueueStore();
			const store = new PlaybackStore();

			const progressStore = await attach(store, queueStore);
			store.playTracks([
				track1,
			]);
			const writesAfterPlay = queueStore.writeCount;

			// the queue payload is debounced, but the checkpoint lands straight away so a kill inside
			// the debounce window still restores the seek target rather than the pre-seek position
			store.seekTo(12);
			expect(queueStore.writeCount).toBe(writesAfterPlay);
			expect(checkpointIn(progressStore)?.progressSeconds).toBe(12);

			// playPause (pause) persists immediately
			store.playPause();
			expect(queueStore.writeCount).toBe(writesAfterPlay + 1);
		});

		it('ignores invalid cached payloads', async () => {
			const queueStore = new InMemoryQueueStore();
			queueStore.values.set(
				'queue',
				JSON.stringify({
					trackIndex: 0,
					tracks: 'invalid',
				}),
			);

			const store = new PlaybackStore();
			await attach(store, queueStore);

			expect(store.tracks).toEqual([]);
			expect(store.track).toBeNull();
			expect(store.trackIndex).toBe(0);
		});

		it('does not overwrite user-initiated play() if it races the async restore', async () => {
			let resolveRead!: (value: string) => void;
			const deferredStore = {
				fetchString: (key: string): Promise<string> =>
					key === 'queue_active'
						? Promise.reject(new Error('missing'))
						: new Promise((resolve) => {
								resolveRead = resolve;
							}),
				storeString: (_key: string, _value: string): Promise<void> => Promise.resolve(),
			};

			const store = new PlaybackStore();
			const restorePromise = store.setPersistence({
				progress: new InMemoryQueueStore(),
				queue: deferredStore,
			});

			// user plays before the restore finishes
			store.play(
				[
					track1,
					track2,
				],
				album,
				0,
			);
			expect(store.track).toBe(track1);
			expect(store.isPlaying).toBe(true);

			// resolve the restore with different data
			resolveRead(
				JSON.stringify({
					album: {
						...album,
						id: 'old-album',
					},
					artistLogoUrls: [
						null,
					],
					progressSeconds: 99,
					trackIndex: 0,
					tracks: [
						track3,
					],
				}),
			);
			await restorePromise;

			// user-initiated state must be preserved
			expect(store.tracks).toEqual([
				track1,
				track2,
			]);
			expect(store.track).toBe(track1);
			expect(store.isPlaying).toBe(true);
			expect(store.progressSeconds).toBe(0);
		});

		it('does not overwrite user-initiated playPause() if it races the async restore', async () => {
			let resolveRead!: (value: string) => void;
			const deferredStore = {
				fetchString: (key: string): Promise<string> =>
					key === 'queue_active'
						? Promise.reject(new Error('missing'))
						: new Promise((resolve) => {
								resolveRead = resolve;
							}),
				storeString: (_key: string, _value: string): Promise<void> => Promise.resolve(),
			};

			const store = new PlaybackStore();
			const restorePromise = store.setPersistence({
				progress: new InMemoryQueueStore(),
				queue: deferredStore,
			});

			// user resumes playback (e.g. after a background session) before the restore
			// finishes; the restore must not clobber isPlaying back to false
			store.playPause();
			expect(store.isPlaying).toBe(true);

			resolveRead(
				JSON.stringify({
					album,
					artistLogoUrls: [
						null,
					],
					progressSeconds: 10,
					trackIndex: 0,
					tracks: [
						track1,
					],
				}),
			);
			await restorePromise;

			expect(store.isPlaying).toBe(true);
		});

		it('does not overwrite user-initiated stop() if it races the async restore', async () => {
			let resolveRead!: (value: string) => void;
			const deferredStore = {
				fetchString: (key: string): Promise<string> =>
					key === 'queue_active'
						? Promise.reject(new Error('missing'))
						: new Promise((resolve) => {
								resolveRead = resolve;
							}),
				storeString: (_key: string, _value: string): Promise<void> => Promise.resolve(),
			};

			const store = new PlaybackStore();
			const restorePromise = store.setPersistence({
				progress: new InMemoryQueueStore(),
				queue: deferredStore,
			});

			store.stop();
			expect(store.tracks).toEqual([]);
			expect(store.isPlaying).toBe(false);

			resolveRead(
				JSON.stringify({
					album,
					artistLogoUrls: [
						null,
					],
					progressSeconds: 10,
					trackIndex: 0,
					tracks: [
						track1,
					],
				}),
			);
			await restorePromise;

			// stop() must not be undone by the restore
			expect(store.tracks).toEqual([]);
			expect(store.track).toBeNull();
			expect(store.isPlaying).toBe(false);
		});

		it('restores normally when no play action races it', async () => {
			let resolveRead!: (value: string) => void;
			const deferredStore = {
				fetchString: (key: string): Promise<string> =>
					key === 'queue_active'
						? Promise.reject(new Error('missing'))
						: new Promise((resolve) => {
								resolveRead = resolve;
							}),
				storeString: (_key: string, _value: string): Promise<void> => Promise.resolve(),
			};

			const store = new PlaybackStore();
			const progressStore = new InMemoryQueueStore();
			progressStore.values.set(
				'progress',
				JSON.stringify({
					epoch: 'e1',
					progressSeconds: 42,
					trackId: 'track-2',
				}),
			);
			const restorePromise = store.setPersistence({
				progress: progressStore,
				queue: deferredStore,
			});

			resolveRead(
				JSON.stringify({
					album,
					artistLogoUrls: [
						null,
						null,
					],
					epoch: 'e1',
					trackIndex: 1,
					tracks: [
						track1,
						track2,
					],
				}),
			);
			await restorePromise;

			expect(store.tracks).toEqual([
				track1,
				track2,
			]);
			expect(store.track).toEqual(track2);
			expect(store.progressSeconds).toBe(42);
		});

		it('skips restore when queue_active marker is false', async () => {
			const queueStore = new InMemoryQueueStore();
			queueStore.values.set('queue_active', 'false');
			queueStore.values.set(
				'queue',
				JSON.stringify({
					album,
					artistLogoUrls: [
						null,
					],
					progressSeconds: 10,
					trackIndex: 0,
					tracks: [
						track1,
					],
				}),
			);

			const store = new PlaybackStore();
			await attach(store, queueStore);

			expect(store.tracks).toEqual([]);
			expect(store.track).toBeNull();
			expect(store.isPlaying).toBe(false);
		});

		it('stop() writes queue_active=false before full queue write', async () => {
			const writes: Array<{
				key: string;
				value: string;
			}> = [];
			const trackingStore = {
				fetchString: (_key: string): Promise<string> => Promise.reject(new Error('missing')),
				storeString: (key: string, value: string): Promise<void> => {
					writes.push({
						key,
						value,
					});
					return Promise.resolve();
				},
			};

			const store = new PlaybackStore();
			await attach(store, trackingStore);
			store.playTracks([
				track1,
			]);
			writes.length = 0;

			store.stop();

			expect(writes[0]).toEqual({
				key: 'queue_active',
				value: 'false',
			});
			expect(writes[1]?.key).toBe('queue');
		});

		it('reconciles the restored queue to the native engine track when it advanced in the background', async () => {
			const queueStore = new InMemoryQueueStore();
			const progressStore = new InMemoryQueueStore();
			seedRestore(queueStore, progressStore, 0, 33, 'track-1');

			const store = new PlaybackStore();
			await store.setPersistence({
				currentNativeTrack: () => ({
					positionSeconds: 12,
					trackId: 'track-3',
				}),
				isPlaying: () => true,
				progress: progressStore,
				queue: queueStore,
			});

			expect(store.trackIndex).toBe(2);
			expect(store.track).toEqual(track3);
			expect(store.progressSeconds).toBe(12);
		});

		it('persists the queue when the native snap moved the index', async () => {
			const queueStore = new InMemoryQueueStore();
			const progressStore = new InMemoryQueueStore();
			seedRestore(queueStore, progressStore, 0, 33, 'track-1');

			const store = new PlaybackStore();
			await store.setPersistence({
				currentNativeTrack: () => ({
					positionSeconds: 12,
					trackId: 'track-3',
				}),
				isPlaying: () => true,
				progress: progressStore,
				queue: queueStore,
			});

			expect(queueIn(queueStore)?.trackIndex).toBe(2);
			expect(queueIn(queueStore)?.epoch).not.toBe('e1');
		});

		it('does not persist when the native track already matches the restored index', async () => {
			const queueStore = new InMemoryQueueStore();
			const progressStore = new InMemoryQueueStore();
			seedRestore(queueStore, progressStore, 0, 33, 'track-1');
			const before = queueStore.values.get('queue');

			const store = new PlaybackStore();
			await store.setPersistence({
				currentNativeTrack: () => ({
					positionSeconds: 12,
					trackId: 'track-1',
				}),
				isPlaying: () => true,
				progress: progressStore,
				queue: queueStore,
			});

			expect(queueStore.values.get('queue')).toBe(before);
		});

		it('uses the persisted values when no native track callback is given', async () => {
			const queueStore = new InMemoryQueueStore();
			const progressStore = new InMemoryQueueStore();
			seedRestore(queueStore, progressStore, 0, 33, 'track-1');

			const store = new PlaybackStore();
			await attach(store, queueStore, progressStore);

			expect(store.trackIndex).toBe(0);
			expect(store.progressSeconds).toBe(33);
		});

		it('falls back to persisted values when the native track is not in the restored queue', async () => {
			const queueStore = new InMemoryQueueStore();
			const progressStore = new InMemoryQueueStore();
			seedRestore(queueStore, progressStore, 0, 33, 'track-1');

			const store = new PlaybackStore();
			await store.setPersistence({
				currentNativeTrack: () => ({
					positionSeconds: 5,
					trackId: 'not-in-queue',
				}),
				isPlaying: () => true,
				progress: progressStore,
				queue: queueStore,
			});

			expect(store.trackIndex).toBe(0);
			expect(store.progressSeconds).toBe(33);
		});
	});

	describe('progress checkpointing', () => {
		it('leaves the queue payload byte-identical across a checkpoint', async () => {
			const queueStore = new InMemoryQueueStore();
			const store = new PlaybackStore();
			await attach(store, queueStore);
			store.playTracks([
				track1,
			]);
			const before = queueStore.values.get('queue');

			store.updateProgress(6);

			expect(queueStore.values.get('queue')).toBe(before);
		});

		it('writes both stores on a queue mutation, under the same epoch', async () => {
			const queueStore = new InMemoryQueueStore();
			const store = new PlaybackStore();
			const progressStore = await attach(store, queueStore);

			store.playTracks([
				track1,
				track2,
			]);

			expect(queueIn(queueStore)?.epoch).toBeDefined();
			expect(checkpointIn(progressStore)?.epoch).toBe(queueIn(queueStore)?.epoch as string);
		});

		it('mints a fresh epoch on every queue write', async () => {
			const queueStore = new InMemoryQueueStore();
			const store = new PlaybackStore();
			await attach(store, queueStore);

			store.playTracks([
				track1,
				track2,
			]);
			const first = queueIn(queueStore)?.epoch;
			store.next();

			expect(queueIn(queueStore)?.epoch).not.toBe(first as string);
		});

		it('does not checkpoint while paused', async () => {
			const queueStore = new InMemoryQueueStore();
			const store = new PlaybackStore();
			const progressStore = await attach(store, queueStore);
			store.playTracks([
				track1,
			]);
			store.playPause();
			const writes = progressStore.writeCount;

			store.updateProgress(20);

			expect(progressStore.writeCount).toBe(writes);
		});

		it('resets the checkpoint baseline when a track loop restarts', async () => {
			const queueStore = new InMemoryQueueStore();
			const store = new PlaybackStore();
			const progressStore = await attach(store, queueStore);
			store.playTracks([
				track1,
			]);
			store.loopMode = 'track';
			store.updateProgress(track1.duration);
			const writes = progressStore.writeCount;

			store.updateProgress(5);

			expect(progressStore.writeCount).toBe(writes + 1);
		});

		it('records an unmatchable track id when the queue is empty', async () => {
			const queueStore = new InMemoryQueueStore();
			const store = new PlaybackStore();
			const progressStore = await attach(store, queueStore);
			store.playTracks([
				track1,
			]);

			store.stop();

			expect(checkpointIn(progressStore)?.trackId).toBe('');
		});
	});

	describe('checkpoint restore precedence', () => {
		async function restoreWith(
			checkpoint: unknown,
			trackIndex = 1,
			queueTracks: Array<Track> = [
				track1,
				track2,
				track3,
			],
		): Promise<PlaybackStore> {
			const queueStore = new InMemoryQueueStore();
			const progressStore = new InMemoryQueueStore();
			queueStore.values.set(
				'queue',
				JSON.stringify({
					album,
					artistLogoUrls: queueTracks.map(() => null),
					epoch: 'e1',
					trackIndex,
					tracks: queueTracks,
				}),
			);
			if (checkpoint !== undefined) {
				progressStore.values.set(
					'progress',
					typeof checkpoint === 'string' ? checkpoint : JSON.stringify(checkpoint),
				);
			}

			const store = new PlaybackStore();
			await attach(store, queueStore, progressStore);
			return store;
		}

		it('applies a checkpoint whose epoch and track both match', async () => {
			const store = await restoreWith({
				epoch: 'e1',
				progressSeconds: 88,
				trackId: 'track-2',
			});
			expect(store.progressSeconds).toBe(88);
		});

		it('rejects a checkpoint from an earlier epoch', async () => {
			const store = await restoreWith({
				epoch: 'e0',
				progressSeconds: 88,
				trackId: 'track-2',
			});
			expect(store.progressSeconds).toBe(0);
		});

		it('rejects a checkpoint written for a different track', async () => {
			const store = await restoreWith({
				epoch: 'e1',
				progressSeconds: 88,
				trackId: 'track-1',
			});
			expect(store.progressSeconds).toBe(0);
		});

		it('rejects a checkpoint with an empty track id', async () => {
			const store = await restoreWith({
				epoch: 'e1',
				progressSeconds: 88,
				trackId: '',
			});
			expect(store.progressSeconds).toBe(0);
		});

		it('restores the queue when no checkpoint has ever been written', async () => {
			const store = await restoreWith(undefined);
			expect(store.tracks).toEqual([
				track1,
				track2,
				track3,
			]);
			expect(store.trackIndex).toBe(1);
			expect(store.progressSeconds).toBe(0);
		});

		it('ignores a malformed checkpoint without losing the queue', async () => {
			const store = await restoreWith('not json');
			expect(store.tracks).toEqual([
				track1,
				track2,
				track3,
			]);
			expect(store.progressSeconds).toBe(0);
		});

		// the queue can hold the same track more than once, so a matching track id is not evidence
		// that the checkpoint describes the track now current
		it('rejects a checkpoint left behind by a jump to a duplicate of the same track', async () => {
			const store = await restoreWith(
				{
					epoch: 'e0',
					progressSeconds: 90,
					trackId: 'track-1',
				},
				2,
				[
					track1,
					track2,
					track1,
					track3,
				],
			);

			expect(store.trackIndex).toBe(2);
			expect(store.track).toEqual(track1);
			expect(store.progressSeconds).toBe(0);
		});

		it('adopts the restored epoch so the next checkpoint is usable', async () => {
			const queueStore = new InMemoryQueueStore();
			const progressStore = new InMemoryQueueStore();
			seedRestore(queueStore, progressStore, 0, 0, 'track-1');

			const store = new PlaybackStore();
			await store.setPersistence({
				isPlaying: () => true,
				progress: progressStore,
				queue: queueStore,
			});
			store.updateProgress(10);

			expect(checkpointIn(progressStore)?.epoch).toBe('e1');
			expect(checkpointIn(progressStore)?.progressSeconds).toBe(10);
		});

		it('restores a seek that landed before the debounced queue write', async () => {
			const queueStore = new InMemoryQueueStore();
			const progressStore = new InMemoryQueueStore();
			const store = new PlaybackStore();
			await attach(store, queueStore, progressStore);
			store.playTracks([
				track1,
			]);
			store.updateProgress(60);
			store.seekTo(12);

			const restored = new PlaybackStore();
			await attach(restored, queueStore, progressStore);

			expect(restored.progressSeconds).toBe(12);
		});
	});
});

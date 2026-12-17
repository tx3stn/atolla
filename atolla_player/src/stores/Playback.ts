import type { Album } from 'atolla_core/src/models/Album';
import { isTrack, sanitizeTracks, type Track } from 'atolla_core/src/models/Track';
import { getLogger } from 'atolla_core/src/services/Logger';
import type { KeyValueStore } from 'atolla_core/src/stores/KeyValueStore';

const log = getLogger('PlaybackStore');

type PlaybackListener = () => void;

interface QueueFiller {
	dispose(): void;
}

interface PersistedPlaybackQueue {
	album: Album | null;
	artistLogoUrls: Array<string | null>;
	epoch?: string;
	playlistIds?: Array<string | null>;
	trackIndex: number;
	tracks: Array<Track>;
	upNext?: Array<boolean>;
}

interface PersistedPlaybackProgress {
	epoch: string;
	progressSeconds: number;
	trackId: string;
}

interface PlaybackPersistence {
	currentNativeTrack?: () => {
		trackId: string;
		positionSeconds: number;
	} | null;
	isPlaying?: () => boolean;
	progress: KeyValueStore;
	queue: KeyValueStore;
}

const playbackQueueCacheKey = 'queue';
const playbackActiveKey = 'queue_active';
const playbackProgressKey = 'progress';
const progressPersistStepSeconds = 5;
const PREVIOUS_RESTART_THRESHOLD_SECONDS = 3;
const MAX_PERSISTED_QUEUE_TRACKS = 100;
const PERSISTED_QUEUE_BEHIND = 25;

export const LoopModes = {
	none: 'none',
	queue: 'queue',
	track: 'track',
} as const;

export type LoopMode = (typeof LoopModes)[keyof typeof LoopModes];

export const PlayheadMoves = {
	finished: 'finished',
	jumped: 'jumped',
} as const;

export type PlayheadMove = (typeof PlayheadMoves)[keyof typeof PlayheadMoves];

export function shuffleArray<T>(arr: Array<T>): Array<T> {
	const copy = [
		...arr,
	];
	for (let i = copy.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[copy[i], copy[j]] = [
			copy[j],
			copy[i],
		];
	}
	return copy;
}

export class PlaybackStore {
	private listeners = new Set<PlaybackListener>();
	private _artistLogoUrls: Array<string | null> = [];
	private _playlistIds: Array<string | null> = [];
	private _upNext: Array<boolean> = [];
	private queueFiller: QueueFiller | null = null;
	private queueStore: KeyValueStore | null = null;
	private progressStore: KeyValueStore | null = null;
	private queueStoreLoadToken = 0;
	private queueRestoreSuperseded = false;
	private lastPersistedProgressSeconds = 0;
	private persistEpoch = '';
	private persistEpochSequence = 0;
	private seekPersistTimer: ReturnType<typeof setTimeout> | null = null;
	private notifySuspendDepth = 0;
	private notifyPendingDuringSuspend = false;
	private lastNotifiedTracks: Array<Track> | null = null;

	album: Album | null = null;
	isPlaying: boolean = false;
	loopMode: LoopMode = LoopModes.none;
	progressSeconds: number = 0;
	seekTarget: number | null = null;
	trackIndex: number = 0;
	tracks: Array<Track> = [];
	// bumped whenever the queue array changes, so subscribers that collapse progress-only
	// notifications can still see a reorder (which leaves track, index and length identical)
	queueRevision: number = 0;
	playheadMove: PlayheadMove = PlayheadMoves.jumped;
	playheadRevision: number = 0;
	// deliberate track changes (play/previous/jump) may rebuild the native queue backward; a restore/reconcile snap following the engine must not (that snap is the stale wake-race the native guard suppresses); read by NativeAudioPlayer when configuring the engine
	allowBackwardRebuild: boolean = true;

	async setPersistence(persistence: PlaybackPersistence | null): Promise<void> {
		const store = persistence?.queue ?? null;
		const isPlayingFn = persistence?.isPlaying;
		const currentNativeTrackFn = persistence?.currentNativeTrack;
		this.queueStore = store;
		this.progressStore = persistence?.progress ?? null;
		const token = ++this.queueStoreLoadToken;
		this.queueRestoreSuperseded = false;

		if (!store) {
			return;
		}

		try {
			const [activeMarker, raw, rawProgress] = await Promise.all([
				store.fetchString(playbackActiveKey).catch(() => ''),
				store.fetchString(playbackQueueCacheKey),
				this.progressStore?.fetchString(playbackProgressKey).catch(() => '') ?? '',
			]);
			if (
				token !== this.queueStoreLoadToken ||
				this.queueStore !== store ||
				this.queueRestoreSuperseded
			) {
				log.debug('queue restore aborted', {
					storeMismatch: this.queueStore !== store,
					superseded: this.queueRestoreSuperseded,
					tokenMismatch: token !== this.queueStoreLoadToken,
				});
				return;
			}

			if (activeMarker === 'false') {
				log.debug('queue restore skipped: inactive marker set');
				return;
			}

			const parsed = JSON.parse(raw);
			if (!isPersistedPlaybackQueue(parsed)) {
				log.warn('queue restore: invalid persisted data');
				return;
			}

			this.tracks = sanitizeTracks(parsed.tracks);
			this.album = parsed.album;
			this.trackIndex = Math.max(0, Math.min(parsed.trackIndex, parsed.tracks.length - 1));
			this._artistLogoUrls = parsed.tracks.map((_, index) => parsed.artistLogoUrls[index] ?? null);
			this._playlistIds = parsed.tracks.map((_, index) => parsed.playlistIds?.[index] ?? null);
			this._upNext = parsed.tracks.map((_, index) => parsed.upNext?.[index] === true);
			this.persistEpoch = parsed.epoch ?? '';

			this.isPlaying = isPlayingFn?.() === true;
			const currentTrack = this.tracks[this.trackIndex] ?? null;
			const maxProgress = currentTrack?.duration ?? 0;

			const checkpoint = parsePersistedProgress(rawProgress);
			this.progressSeconds =
				checkpoint != null &&
				checkpoint.epoch === this.persistEpoch &&
				checkpoint.trackId === currentTrack?.id
					? Math.max(0, Math.min(checkpoint.progressSeconds, maxProgress))
					: 0;
			log.debug('queue restore applied', {
				isPlaying: this.isPlaying,
				progressSeconds: this.progressSeconds,
				trackCount: parsed.tracks.length,
				trackIndex: this.trackIndex,
			});
			this.lastPersistedProgressSeconds = this.progressSeconds;
			this.seekTarget = null;
			// persisted index/progress can be stale (engine auto-advanced while JS was frozen); snap to the engine's track before notifying so App.tsx computes a matching source
			const nativeNow = currentNativeTrackFn?.() ?? null;
			if (nativeNow?.trackId) {
				const nativeIndex = this.indexOfNearestTrackId(nativeNow.trackId);
				if (nativeIndex !== -1) {
					const movedIndex = nativeIndex !== this.trackIndex;
					this.trackIndex = nativeIndex;
					const nativeMaxProgress = this.tracks[nativeIndex]?.duration ?? 0;
					const nativeProgress = Number.isFinite(nativeNow.positionSeconds)
						? nativeNow.positionSeconds
						: 0;
					this.progressSeconds = Math.max(0, Math.min(nativeProgress, nativeMaxProgress));
					this.lastPersistedProgressSeconds = this.progressSeconds;
					// disk still points at the track the engine has already left, and the checkpoint no
					// longer rewrites the queue, so without this the stale index survives until the next
					// queue event
					if (movedIndex) {
						this.persistQueue();
					}
				}
				// a restore follows the engine, so don't let a stale restored track shove it backward.
				// with no engine there is nothing to follow, and the restored position still has to be
				// seeked to, so this stays true on a cold start
				this.allowBackwardRebuild = false;
			}
			this.movePlayhead(PlayheadMoves.jumped);
			this.notify();
		} catch {
			// best effort restore
		}
	}

	cycleLoopMode(): void {
		switch (this.loopMode) {
			case LoopModes.none:
				this.setLoopMode(LoopModes.queue);
				break;
			case LoopModes.queue:
				this.setLoopMode(LoopModes.track);
				break;
			default:
				this.setLoopMode(LoopModes.none);
				break;
		}
	}

	get artistLogoUrl(): string | null {
		return this._artistLogoUrls[this.trackIndex] ?? null;
	}

	get nextTrack(): Track | null {
		const following = this.tracks[this.trackIndex + 1];
		if (following !== undefined) {
			return following;
		}
		if (this.loopMode === LoopModes.queue) {
			return this.tracks[0] ?? null;
		}
		return null;
	}

	// artist id whose logo is missing for the current track, or null when there's already a logo, no current track, or nothing to resolve from
	get unresolvedArtistLogoArtistId(): string | null {
		if (!this.track || this.artistLogoUrl) return null;
		return this.track.artistId ?? this.album?.artistId ?? null;
	}

	get track(): Track | null {
		return this.tracks[this.trackIndex] ?? null;
	}

	playlistIdAt(index: number): string | null {
		return this._playlistIds[index] ?? null;
	}

	subscribe(listener: PlaybackListener): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	play(tracks: Array<Track>, album: Album, startIndex = 0): void {
		log.debug('play', {
			albumId: album?.id,
			startIndex,
			trackCount: tracks.length,
		});
		const sanitizedTracks = sanitizeTracks(tracks);
		const clampedIndex = Math.max(0, Math.min(sanitizedTracks.length - 1, startIndex));
		this.setQueueFiller(null);
		this.queueRestoreSuperseded = true;
		this.allowBackwardRebuild = true;
		this.tracks = sanitizedTracks;
		this.album = album;
		this.trackIndex = clampedIndex;
		this.isPlaying = true;
		this.progressSeconds = 0;
		this.seekTarget = null;
		this._artistLogoUrls = [];
		this._playlistIds = sanitizedTracks.map(() => null);
		this.clearUpNext();
		this.movePlayhead(PlayheadMoves.jumped);
		// clear inactive marker so the next cold start can restore this queue
		void this.queueStore?.storeString(playbackActiveKey, 'true').catch(() => {});
		this.persistQueue();
		this.notify();
	}

	jumpToIndex(index: number): void {
		log.debug('jumpToIndex', {
			index,
			trackCount: this.tracks.length,
		});
		this.queueRestoreSuperseded = true;
		this.allowBackwardRebuild = true;
		const clamped = Math.max(0, Math.min(this.tracks.length - 1, index));
		this.trackIndex = clamped;
		this.progressSeconds = 0;
		this.seekTarget = null;
		this.isPlaying = true;
		this.movePlayhead(PlayheadMoves.jumped);
		this.persistQueue();
		this.notify();
	}

	next(): void {
		if (this.trackIndex >= this.tracks.length - 1) {
			// already at the tail: nothing to advance to, but still notify so the shuffle
			// loader can top up when the user has skipped to the end before a page landed
			this.notify();
			return;
		}
		this.allowBackwardRebuild = true;
		this.trackIndex += 1;
		this.progressSeconds = 0;
		this.seekTarget = null;
		this.movePlayhead(PlayheadMoves.jumped);
		this.persistQueue();
		this.notify();
	}

	// reconciles the store with native auto-advances that happened while JS was frozen: the
	// engine reports the trackId that finished and the store jumps to the track after it.
	// never sets seekTarget (the native player already moved); idempotent for stale completions
	advancePastTrackId(finishedTrackId: string, move: PlayheadMove): void {
		if (this.tracks.length === 0 || !finishedTrackId) {
			return;
		}

		this.allowBackwardRebuild = false;

		if (this.loopMode === LoopModes.track) {
			if (this.track?.id !== finishedTrackId) {
				return;
			}
			this.progressSeconds = 0;
			this.movePlayhead(move);
			this.persistQueue();
			this.notify();
			return;
		}

		let finishedIndex = -1;
		for (let index = this.trackIndex; index < this.tracks.length; index++) {
			if (this.tracks[index]?.id === finishedTrackId) {
				finishedIndex = index;
				break;
			}
		}
		if (finishedIndex === -1) {
			return;
		}

		if (finishedIndex >= this.tracks.length - 1) {
			if (this.loopMode === LoopModes.queue) {
				this.trackIndex = 0;
				this.progressSeconds = 0;
				this.clearUpNext();
				this.movePlayhead(move);
			} else {
				this.trackIndex = finishedIndex;
				this.progressSeconds = this.tracks[finishedIndex]?.duration ?? 0;
				this.isPlaying = false;
			}
		} else {
			this.trackIndex = finishedIndex + 1;
			this.progressSeconds = 0;
			this.movePlayhead(move);
		}

		this.persistQueue();
		this.notify();
	}

	// reconciles the store with a native track jump (e.g. the notification's previous button
	// stepping back through history while JS was frozen): the engine reports the track now
	// current and the store follows. never sets seekTarget (the native player already moved);
	// duplicate ids resolve to the occurrence nearest the current index
	jumpToTrackId(trackId: string): void {
		if (!trackId || this.tracks.length === 0) {
			return;
		}

		const targetIndex = this.indexOfNearestTrackId(trackId);
		if (targetIndex === -1) {
			return;
		}

		this.allowBackwardRebuild = false;
		this.trackIndex = targetIndex;
		this.progressSeconds = 0;
		this.movePlayhead(PlayheadMoves.jumped);
		this.persistQueue();
		this.notify();
	}

	// reconciles the store to the native engine's actual current track and position on wake,
	// before App.tsx computes a playback source. while JS was frozen the engine auto-advanced;
	// the store (and disk) are stale, and pushing the stale source down makes the native player
	// rebuild its queue from position 0 (audible as a restart)
	reconcileToNativeTrack(trackId: string, positionSeconds: number, move: PlayheadMove): void {
		if (!trackId || this.tracks.length === 0) {
			return;
		}

		const targetIndex = this.indexOfNearestTrackId(trackId);
		if (targetIndex === -1) {
			return;
		}

		const maxProgress = this.tracks[targetIndex]?.duration ?? 0;
		const clamped = Number.isFinite(positionSeconds)
			? Math.max(0, Math.min(positionSeconds, maxProgress))
			: 0;

		if (this.trackIndex === targetIndex && this.progressSeconds === clamped) {
			return;
		}

		this.allowBackwardRebuild = false;
		this.trackIndex = targetIndex;
		this.progressSeconds = clamped;
		this.seekTarget = null;
		this.lastPersistedProgressSeconds = clamped;
		this.movePlayhead(move);
		this.persistQueue();
		this.notify();
	}

	// index of the occurrence of trackId nearest the current trackIndex, or -1 when absent
	private indexOfNearestTrackId(trackId: string): number {
		let targetIndex = -1;
		let bestDistance = Number.POSITIVE_INFINITY;
		for (let index = 0; index < this.tracks.length; index++) {
			if (this.tracks[index]?.id !== trackId) {
				continue;
			}
			const distance = Math.abs(index - this.trackIndex);
			if (distance < bestDistance) {
				targetIndex = index;
				bestDistance = distance;
			}
		}
		return targetIndex;
	}

	previous(): void {
		this.allowBackwardRebuild = true;
		this.trackIndex = Math.max(this.trackIndex - 1, 0);
		this.progressSeconds = 0;
		this.seekTarget = null;
		this.movePlayhead(PlayheadMoves.jumped);
		this.persistQueue();
		this.notify();
	}

	// restart the current track when more than ~3s in (or already first), else go back a track
	previousOrRestart(): void {
		if (this.progressSeconds > PREVIOUS_RESTART_THRESHOLD_SECONDS || this.trackIndex === 0) {
			this.seekTo(0);
			return;
		}
		this.previous();
	}

	playPause(): void {
		log.debug('playPause', {
			trackId: this.track?.id,
			wasPlaying: this.isPlaying,
		});
		// an explicit user toggle must win over a still-resolving queue restore, which would
		// otherwise overwrite isPlaying with the (possibly stale) native snapshot
		this.queueRestoreSuperseded = true;
		this.isPlaying = !this.isPlaying;
		if (!this.isPlaying) {
			this.persistQueue();
		}
		this.notify();
	}

	// reconciles the store's playing state with the native engine on wake, when the native
	// player advanced through tracks while JS was frozen and is still playing: the store must
	// follow it rather than push a stale paused state. idempotent and side-effect-free beyond
	// the notification (isPlaying isn't persisted)
	setLoopMode(mode: LoopMode): void {
		if (this.loopMode === mode) {
			return;
		}
		this.loopMode = mode;
		this.notify();
	}

	setPlaying(isPlaying: boolean): void {
		if (this.isPlaying === isPlaying) {
			return;
		}
		this.isPlaying = isPlaying;
		this.notify();
	}

	setQueueFiller(filler: QueueFiller | null): void {
		if (this.queueFiller !== null && this.queueFiller !== filler) {
			this.queueFiller.dispose();
		}
		this.queueFiller = filler;
	}

	updateProgress(seconds: number): void {
		const activeTrack = this.track;
		if (!activeTrack) return;

		this.seekTarget = null;

		let queueStateChanged = false;

		if (seconds >= activeTrack.duration) {
			if (this.loopMode === LoopModes.track) {
				this.progressSeconds = 0;
				this.seekTarget = 0;
				// this branch resets position without persisting, so the checkpoint baseline has to come
				// back with it or the step below stays negative for the whole looped play-through
				this.lastPersistedProgressSeconds = 0;
				this.movePlayhead(PlayheadMoves.jumped);
			} else if (this.trackIndex >= this.tracks.length - 1) {
				if (this.loopMode === LoopModes.queue && this.tracks.length > 0) {
					this.allowBackwardRebuild = true;
					this.trackIndex = 0;
					this.progressSeconds = 0;
					this.seekTarget = 0;
					this.clearUpNext();
					this.movePlayhead(PlayheadMoves.jumped);
					queueStateChanged = true;
				} else {
					this.progressSeconds = activeTrack.duration;
					this.isPlaying = false;
					this.persistQueue();
				}
			} else {
				this.allowBackwardRebuild = true;
				this.trackIndex += 1;
				this.progressSeconds = 0;
				this.movePlayhead(PlayheadMoves.jumped);
				queueStateChanged = true;
			}
		} else {
			this.progressSeconds = seconds;
			if (
				this.isPlaying &&
				this.progressSeconds - this.lastPersistedProgressSeconds >= progressPersistStepSeconds
			) {
				this.persistProgress();
			}
		}

		if (queueStateChanged) {
			this.persistQueue();
		}

		this.notify();
	}

	seekTo(seconds: number): void {
		const activeTrack = this.track;
		if (!activeTrack) return;

		const clamped = Math.max(0, Math.min(activeTrack.duration, seconds));
		this.seekTarget = clamped;
		this.progressSeconds = clamped;
		// update the persisted baseline so the step logic in updateProgress doesn't immediately
		// fire another persist when playback resumes after seeking
		this.lastPersistedProgressSeconds = clamped;
		// seeks come from taps, never a drag, so the small key can be written on every one; that closes
		// the window where a kill inside the debounce restored the pre-seek position. the queue is not
		// small, so it stays debounced — and a seek changes neither tracks nor index, so the checkpoint
		// refines the current queue rather than outrunning it
		this.persistProgress();
		this.movePlayhead(PlayheadMoves.jumped);
		if (this.seekPersistTimer != null) clearTimeout(this.seekPersistTimer);
		this.seekPersistTimer = setTimeout(() => {
			this.seekPersistTimer = null;
			this.persistQueue();
		}, 400);
		this.notify();
	}

	persistNow(): void {
		this.persistQueue();
	}

	skipForward(seconds = 10): void {
		this.seekTo(this.progressSeconds + seconds);
	}

	stop(): void {
		this.setQueueFiller(null);
		this.queueRestoreSuperseded = true;
		this.tracks = [];
		this.album = null;
		this._artistLogoUrls = [];
		this._playlistIds = [];
		this._upNext = [];
		this.isPlaying = false;
		this.progressSeconds = 0;
		this.trackIndex = 0;
		this.movePlayhead(PlayheadMoves.jumped);
		// write the inactive marker before the full queue payload so that if the process is
		// killed between the two writes, setPersistence sees active=false and skips restoration
		// even though the queue payload still has tracks
		void this.queueStore?.storeString(playbackActiveKey, 'false').catch(() => {});
		this.persistQueue();
		this.notify();
	}

	playTracks(tracks: Array<Track>, startIndex = 0, playlistIds?: Array<string | null>): void {
		const sanitizedTracks = sanitizeTracks(tracks);
		const clampedIndex = Math.max(0, Math.min(sanitizedTracks.length - 1, startIndex));
		this.setQueueFiller(null);
		this.queueRestoreSuperseded = true;
		this.allowBackwardRebuild = true;
		this.tracks = sanitizedTracks;
		this.album = null;
		this.trackIndex = clampedIndex;
		this.isPlaying = true;
		this.progressSeconds = 0;
		this._artistLogoUrls = [];
		this._playlistIds = sanitizedTracks.map((_, index) => playlistIds?.[index] ?? null);
		this.clearUpNext();
		this.movePlayhead(PlayheadMoves.jumped);
		void this.queueStore?.storeString(playbackActiveKey, 'true').catch(() => {});
		this.persistQueue();
		this.notify();
	}

	addToQueue(tracks: Array<Track>, playlistIds?: Array<string | null>): void {
		this.tracks = [
			...this.tracks,
			...sanitizeTracks(tracks),
		];
		this._artistLogoUrls = [
			...this._artistLogoUrls,
			...tracks.map(() => null),
		];
		this._playlistIds = [
			...this._playlistIds,
			...tracks.map((_, index) => playlistIds?.[index] ?? null),
		];
		this._upNext = [
			...this._upNext,
			...tracks.map(() => false),
		];
		this.persistQueue();
		this.notify();
	}

	addToUpNext(tracks: Array<Track>, playlistIds?: Array<string | null>): void {
		if (this.tracks.length === 0) {
			this.playTracks(tracks, 0, playlistIds);
			return;
		}

		const blockEnd = this.upNextEndIndex();
		this.insertUpNext(tracks, blockEnd === -1 ? this.trackIndex + 1 : blockEnd + 1, playlistIds);
	}

	playNext(tracks: Array<Track>, playlistIds?: Array<string | null>): void {
		if (this.tracks.length === 0) {
			this.playTracks(tracks, 0, playlistIds);
			return;
		}

		this.insertUpNext(tracks, this.trackIndex + 1, playlistIds);
	}

	removeFromQueueAt(index: number): void {
		if (index < 0 || index >= this.tracks.length) {
			return;
		}

		if (this.tracks.length === 1) {
			this.stop();
			return;
		}

		this.allowBackwardRebuild = true;
		this.tracks = [
			...this.tracks.slice(0, index),
			...this.tracks.slice(index + 1),
		];
		this._artistLogoUrls = [
			...this._artistLogoUrls.slice(0, index),
			...this._artistLogoUrls.slice(index + 1),
		];
		this._playlistIds = [
			...this._playlistIds.slice(0, index),
			...this._playlistIds.slice(index + 1),
		];
		this._upNext = [
			...this._upNext.slice(0, index),
			...this._upNext.slice(index + 1),
		];

		const wasCurrentTrack = index === this.trackIndex;

		if (index < this.trackIndex) {
			this.trackIndex -= 1;
		}

		if (this.trackIndex >= this.tracks.length) {
			this.trackIndex = Math.max(0, this.tracks.length - 1);
			this.progressSeconds = 0;
			this.seekTarget = null;
			this.movePlayhead(PlayheadMoves.jumped);
		} else if (wasCurrentTrack) {
			this.progressSeconds = 0;
			this.seekTarget = null;
			this.movePlayhead(PlayheadMoves.jumped);
		}

		this.persistQueue();
		this.notify();
	}

	moveQueueTrack(fromIndex: number, toIndex: number): void {
		if (
			fromIndex < 0 ||
			fromIndex >= this.tracks.length ||
			toIndex < 0 ||
			toIndex >= this.tracks.length ||
			fromIndex === toIndex
		) {
			return;
		}

		const movedTrack = this.tracks[fromIndex];
		const movedLogoUrl = this._artistLogoUrls[fromIndex] ?? null;
		const movedPlaylistId = this._playlistIds[fromIndex] ?? null;

		const nextTracks = [
			...this.tracks,
		];
		nextTracks.splice(fromIndex, 1);
		nextTracks.splice(toIndex, 0, movedTrack);
		this.tracks = nextTracks;

		const nextLogoUrls = [
			...this._artistLogoUrls,
		];
		nextLogoUrls.splice(fromIndex, 1);
		nextLogoUrls.splice(toIndex, 0, movedLogoUrl);
		this._artistLogoUrls = nextLogoUrls;

		const nextPlaylistIds = [
			...this._playlistIds,
		];
		nextPlaylistIds.splice(fromIndex, 1);
		nextPlaylistIds.splice(toIndex, 0, movedPlaylistId);
		this._playlistIds = nextPlaylistIds;

		const nextUpNext = [
			...this._upNext,
		];
		nextUpNext.splice(fromIndex, 1);
		nextUpNext.splice(toIndex, 0, false);

		if (this.trackIndex === fromIndex) {
			this.trackIndex = toIndex;
		} else if (fromIndex < this.trackIndex && toIndex >= this.trackIndex) {
			this.trackIndex -= 1;
		} else if (fromIndex > this.trackIndex && toIndex <= this.trackIndex) {
			this.trackIndex += 1;
		}

		let deepestOther = -1;
		for (let index = nextUpNext.length - 1; index > this.trackIndex; index--) {
			if (index !== toIndex && nextUpNext[index]) {
				deepestOther = index;
				break;
			}
		}
		nextUpNext[toIndex] =
			toIndex > this.trackIndex && deepestOther !== -1 && toIndex <= deepestOther;
		this._upNext = nextUpNext;

		this.persistQueue();
		this.notify();
	}

	shuffle(): void {
		const start = this.trackIndex + 1;
		const tail = this.tracks.slice(start);
		const tailLogoUrls = this._artistLogoUrls.slice(start);
		const tailPlaylistIds = this._playlistIds.slice(start);
		for (let i = tail.length - 1; i > 0; i--) {
			const j = Math.floor(Math.random() * (i + 1));
			[tail[i], tail[j]] = [
				tail[j],
				tail[i],
			];
			[tailLogoUrls[i], tailLogoUrls[j]] = [
				tailLogoUrls[j],
				tailLogoUrls[i],
			];
			[tailPlaylistIds[i], tailPlaylistIds[j]] = [
				tailPlaylistIds[j],
				tailPlaylistIds[i],
			];
		}
		this.tracks = [
			...this.tracks.slice(0, start),
			...tail,
		];
		this._artistLogoUrls = [
			...this._artistLogoUrls.slice(0, start),
			...tailLogoUrls,
		];
		this._playlistIds = [
			...this._playlistIds.slice(0, start),
			...tailPlaylistIds,
		];
		this.clearUpNext();
		this.persistQueue();
		this.notify();
	}

	private clearUpNext(): void {
		this._upNext = this.tracks.map(() => false);
	}

	private insertUpNext(
		tracks: Array<Track>,
		insertAt: number,
		playlistIds: Array<string | null> | undefined,
	): void {
		const sanitized = sanitizeTracks(tracks);
		this.tracks = [
			...this.tracks.slice(0, insertAt),
			...sanitized,
			...this.tracks.slice(insertAt),
		];
		this._artistLogoUrls = [
			...this._artistLogoUrls.slice(0, insertAt),
			...sanitized.map(() => null),
			...this._artistLogoUrls.slice(insertAt),
		];
		this._playlistIds = [
			...this._playlistIds.slice(0, insertAt),
			...sanitized.map((_, index) => playlistIds?.[index] ?? null),
			...this._playlistIds.slice(insertAt),
		];
		this._upNext = [
			...this._upNext.slice(0, insertAt),
			...sanitized.map(() => true),
			...this._upNext.slice(insertAt),
		];
		this.persistQueue();
		this.notify();
	}

	private upNextEndIndex(): number {
		for (let index = this.tracks.length - 1; index > this.trackIndex; index--) {
			if (this._upNext[index]) {
				return index;
			}
		}
		return -1;
	}

	private persistProgress(): void {
		if (!this.progressStore) {
			return;
		}

		this.lastPersistedProgressSeconds = this.progressSeconds;

		const payload: PersistedPlaybackProgress = {
			epoch: this.persistEpoch,
			progressSeconds: this.progressSeconds,
			trackId: this.track?.id ?? '',
		};

		void this.progressStore.storeString(playbackProgressKey, JSON.stringify(payload)).catch(() => {
			// best effort persistence
		});
	}

	private persistQueue(): void {
		if (!this.queueStore) {
			return;
		}

		const start =
			this.tracks.length > MAX_PERSISTED_QUEUE_TRACKS
				? Math.min(
						Math.max(0, this.trackIndex - PERSISTED_QUEUE_BEHIND),
						this.tracks.length - MAX_PERSISTED_QUEUE_TRACKS,
					)
				: 0;
		const end = start + MAX_PERSISTED_QUEUE_TRACKS;

		// a fresh token on every queue write is what lets a restore tell a checkpoint written against
		// this queue from one that outlived it. the time component keeps tokens from colliding across
		// process restarts, which a bare counter would
		this.persistEpoch = `${Date.now().toString(36)}.${this.persistEpochSequence++}`;
		const payload: PersistedPlaybackQueue = {
			album: this.album,
			artistLogoUrls: this._artistLogoUrls.slice(start, end),
			epoch: this.persistEpoch,
			playlistIds: this._playlistIds.slice(start, end),
			trackIndex: this.trackIndex - start,
			tracks: this.tracks.slice(start, end),
			upNext: this._upNext.slice(start, end),
		};

		void this.queueStore.storeString(playbackQueueCacheKey, JSON.stringify(payload)).catch(() => {
			// best effort persistence
		});
		this.persistProgress();
	}

	setArtistLogoUrl(url: string | null): void {
		if (this.tracks.length === 0) {
			this._artistLogoUrls = [];
			this.notify();
			return;
		}

		const currentTrack = this.track;
		const currentArtistId = currentTrack?.artistId ?? this.album?.artistId ?? null;

		this._artistLogoUrls = this.tracks.map((track, index) => {
			if (index === this.trackIndex) {
				return url;
			}

			if (currentArtistId != null && track.artistId === currentArtistId) {
				return url;
			}

			return this._artistLogoUrls[index] ?? null;
		});
		this.persistQueue();
		this.notify();
	}

	// coalesces every notify() inside fn into a single notification fired once fn returns.
	// used when reconciling buffered native events on wake so the store advances straight to
	// the final track in one update; without it each buffered completion notifies subscribers
	// (and reconfigures the native player) through every intermediate track, audible as skipping
	runBatched(fn: () => void): void {
		this.notifySuspendDepth += 1;
		try {
			fn();
		} finally {
			this.notifySuspendDepth -= 1;
			if (this.notifySuspendDepth === 0 && this.notifyPendingDuringSuspend) {
				this.notifyPendingDuringSuspend = false;
				this.notify();
			}
		}
	}

	private movePlayhead(move: PlayheadMove): void {
		this.playheadMove = move;
		this.playheadRevision += 1;
	}

	private notify(): void {
		// every queue mutation reassigns tracks rather than mutating in place, and each one
		// notifies, so this is the single point every queue change passes through. counted above
		// the suspend check so a runBatched mutation is still recorded
		if (this.tracks !== this.lastNotifiedTracks) {
			this.lastNotifiedTracks = this.tracks;
			this.queueRevision += 1;
		}
		if (this.notifySuspendDepth > 0) {
			this.notifyPendingDuringSuspend = true;
			return;
		}
		for (const listener of [
			...this.listeners,
		]) {
			listener();
		}
	}
}

function isPersistedPlaybackQueue(value: unknown): value is PersistedPlaybackQueue {
	if (!value || typeof value !== 'object') {
		return false;
	}

	const candidate = value as Partial<PersistedPlaybackQueue>;
	if (!Array.isArray(candidate.tracks) || !candidate.tracks.every(isTrack)) {
		return false;
	}

	if (!Array.isArray(candidate.artistLogoUrls)) {
		return false;
	}

	if (!candidate.artistLogoUrls.every((entry) => entry == null || typeof entry === 'string')) {
		return false;
	}

	if (
		candidate.upNext != null &&
		(!Array.isArray(candidate.upNext) ||
			!candidate.upNext.every((entry) => typeof entry === 'boolean'))
	) {
		return false;
	}

	if (typeof candidate.trackIndex !== 'number') {
		return false;
	}

	if (candidate.epoch != null && typeof candidate.epoch !== 'string') {
		return false;
	}

	if (candidate.album != null && !isAlbum(candidate.album)) {
		return false;
	}

	return true;
}

// its own try/catch rather than leaning on the caller's: a malformed checkpoint must not take the
// queue restore down with it
function parsePersistedProgress(raw: string): PersistedPlaybackProgress | null {
	if (!raw) {
		return null;
	}

	try {
		const parsed = JSON.parse(raw);
		return isPersistedPlaybackProgress(parsed) ? parsed : null;
	} catch {
		return null;
	}
}

function isPersistedPlaybackProgress(value: unknown): value is PersistedPlaybackProgress {
	if (!value || typeof value !== 'object') {
		return false;
	}

	const candidate = value as Partial<PersistedPlaybackProgress>;
	return (
		typeof candidate.epoch === 'string' &&
		candidate.epoch.length > 0 &&
		typeof candidate.trackId === 'string' &&
		candidate.trackId.length > 0 &&
		typeof candidate.progressSeconds === 'number' &&
		Number.isFinite(candidate.progressSeconds)
	);
}

function isAlbum(value: unknown): value is Album {
	if (!value || typeof value !== 'object') {
		return false;
	}

	const candidate = value as Partial<Album>;
	return (
		typeof candidate.id === 'string' &&
		typeof candidate.name === 'string' &&
		typeof candidate.artistId === 'string' &&
		typeof candidate.artistName === 'string'
	);
}

import type { Track } from 'atolla_core/src/models/Track';
import { getLogger } from 'atolla_core/src/services/Logger';
import {
	parseNativeAudioCompletedEvent,
	parseNativeAudioErrorEvent,
	parseNativeAudioJumpedEvent,
} from 'atolla_player/src/services/NativeAudioPlaybackEventSync';
import { LoopModes, type PlaybackStore, PlayheadMoves } from 'atolla_player/src/stores/Playback';
import type { AudioEngine } from './Engine';
import type { ResolvedSource } from './SourceResolver';

export const POLL_INTERVAL_MS = 200;

// The native queue holds 32, so a drain that never empties is the engine misbehaving rather than a
// busy speaker.
const MAX_EVENTS_PER_TICK = 32;

// A dead credential fails every track, so advancing past each one burns the whole queue in a few
// seconds. Stopping leaves it on the track that failed.
const MAX_CONSECUTIVE_FAILURES = 3;

// A source that never accepts a seek must not hold the reported position back for good.
const MAX_SEEK_ATTEMPTS = 25;

const TRACK_END_MARGIN_SECONDS = 0.05;

type Bound = ResolvedSource & {
	trackId: string;
};

export interface AudioPlayerDeps {
	audio: AudioEngine;
	playback: PlaybackStore;
	resolveSource: (track: Track) => ResolvedSource | null;
}

export interface AudioPlayer {
	currentNativeTrack: () => {
		positionSeconds: number;
		trackId: string;
	} | null;
	dispose: () => void;
	refresh: () => void;
	start: () => void;
	tick: () => void;
}

export function makeAudioPlayer({ audio, playback, resolveSource }: AudioPlayerDeps): AudioPlayer {
	const log = getLogger('audio');

	let unsubscribe: (() => void) | null = null;
	let bound: Bound | null = null;
	let handed: Bound | null = null;
	let offeredNextId: string | null = null;
	let consecutiveFailures = 0;
	let lastPlaying = false;
	let lastSeekTarget: number | null = null;
	let pendingSeekMs: number | null = null;
	let pendingSeekAttempts = 0;
	let waitingId: string | null = null;
	let waitingNextId: string | null = null;

	const offerSeek = (positionMs: number): void => {
		pendingSeekAttempts = 0;
		pendingSeekMs = audio.seekToMs(positionMs) ? null : positionMs;
	};

	const unbind = (): void => {
		if (audio.currentTrackId() !== '') {
			audio.clear();
		}
		bound = null;
		handed = null;
		offeredNextId = null;
		pendingSeekMs = null;
		waitingNextId = null;
	};

	const bindTrack = (): void => {
		const track = playback.track;

		if (track === undefined || track === null) {
			unbind();
			waitingId = null;
			return;
		}

		const held = track.id === audio.currentTrackId();

		// Swapping the source under a playing track restarts it, so one that resolves differently now
		// waits until it stops. Checked above the resolve, so the position tick never pays for a stat.
		if (held && lastPlaying) {
			return;
		}

		const resolved = resolveSource(track);
		if (resolved === null) {
			if (waitingId !== track.id) {
				log.warn('no source for track', {
					trackId: track.id,
				});
				waitingId = track.id;
			}
			unbind();
			return;
		}

		waitingId = null;

		// Resolved again rather than left alone: a pushed credential rebuilds the transport behind the
		// resolver, and a track paused on the replaced token would otherwise play it.
		if (
			held &&
			bound?.trackId === track.id &&
			bound.source === resolved.source &&
			bound.authHeader === resolved.authHeader
		) {
			return;
		}

		if (!audio.configure(resolved.source, track.id, resolved.authHeader)) {
			log.warn('engine refused the track', {
				trackId: track.id,
			});
			return;
		}

		bound = {
			...resolved,
			trackId: track.id,
		};
		handed = null;
		offeredNextId = null;

		pendingSeekMs = null;
		if (playback.progressSeconds > 0) {
			offerSeek(Math.floor(playback.progressSeconds * 1000));
		}

		lastPlaying = playback.isPlaying;
		audio.setPlaying(playback.isPlaying);
	};

	const upcomingTrack = (): Track | null => {
		const track = playback.track;
		if (track === null || audio.currentTrackId() !== track.id) {
			return null;
		}

		return playback.loopMode === LoopModes.track ? track : playback.nextTrack;
	};

	const bindNextTrack = (): void => {
		const next = upcomingTrack();
		const nextId = next?.id ?? null;
		if (nextId === offeredNextId) {
			return;
		}

		offeredNextId = nextId;
		handed = null;

		if (next === null) {
			waitingNextId = null;
			audio.clearNext();
			return;
		}

		const resolved = resolveSource(next);
		if (resolved === null) {
			if (waitingNextId !== next.id) {
				log.warn('no source for the next track', {
					trackId: next.id,
				});
				waitingNextId = next.id;
			}
			audio.clearNext();
			return;
		}

		waitingNextId = null;

		if (!audio.configureNext(resolved.source, next.id, resolved.authHeader)) {
			log.warn('engine refused the next track', {
				trackId: next.id,
			});
			audio.clearNext();
			return;
		}

		handed = {
			...resolved,
			trackId: next.id,
		};
	};

	const engineMovedOnUnheard = (): boolean =>
		handed !== null &&
		handed.trackId !== bound?.trackId &&
		audio.currentTrackId() === handed.trackId &&
		playback.track?.id === bound?.trackId;

	const applyPlaying = (): void => {
		if (playback.isPlaying === lastPlaying) {
			return;
		}

		lastPlaying = playback.isPlaying;
		audio.setPlaying(playback.isPlaying);
	};

	const applySeek = (): void => {
		const target = playback.seekTarget;

		if (target === null) {
			lastSeekTarget = null;
			return;
		}

		if (target === lastSeekTarget) {
			return;
		}

		lastSeekTarget = target;

		offerSeek(Math.max(0, Math.floor(target * 1000)));
	};

	// The engine answers 0 until the source has prerolled, so a read taken while a seek is pending
	// would overwrite the position it is travelling to.
	const seekPending = (): boolean => {
		if (pendingSeekMs === null) {
			return false;
		}

		if (audio.seekToMs(pendingSeekMs)) {
			pendingSeekMs = null;
			return false;
		}

		pendingSeekAttempts++;
		if (pendingSeekAttempts < MAX_SEEK_ATTEMPTS) {
			return true;
		}

		log.warn('gave up seeking to the position the queue came back with', {
			positionMs: pendingSeekMs,
		});
		pendingSeekMs = null;

		return false;
	};

	const apply = (): void => {
		// Before bindTrack, which assigns lastPlaying itself. Resuming clears the count, so a queue
		// the guard stopped can be retried.
		if (playback.isPlaying && !lastPlaying) {
			consecutiveFailures = 0;
		}

		if (!engineMovedOnUnheard()) {
			bindTrack();
			bindNextTrack();
		}

		if (waitingId !== null) {
			lastSeekTarget = playback.seekTarget;
			return;
		}

		applyPlaying();
		applySeek();
	};

	const refresh = (): void => {
		offeredNextId = null;
		apply();
	};

	const drain = (): void => {
		for (let count = 0; count < MAX_EVENTS_PER_TICK; count++) {
			const event = audio.consumeEvent();
			if (event === '') {
				return;
			}

			const completed = parseNativeAudioCompletedEvent(event);
			if (completed.isCompleted) {
				if (handed !== null && audio.currentTrackId() === handed.trackId) {
					bound = handed;
				}
				handed = null;
				offeredNextId = null;

				if (completed.finishedTrackId === null) {
					playback.next();
				} else {
					playback.advancePastTrackId(completed.finishedTrackId, PlayheadMoves.finished);
				}
				continue;
			}

			const failure = parseNativeAudioErrorEvent(event);
			if (failure !== null) {
				consecutiveFailures++;
				log.warn('playback failed', {
					consecutiveFailures,
					message: failure.message,
					trackId: failure.trackId,
				});

				if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
					playback.setPlaying(false);
					continue;
				}

				if (failure.trackId !== null) {
					playback.advancePastTrackId(failure.trackId, PlayheadMoves.jumped);
				}
				continue;
			}

			const jumped = parseNativeAudioJumpedEvent(event);
			if (jumped !== null) {
				playback.jumpToTrackId(jumped);
			}
		}
	};

	const readPosition = (): void => {
		const track = playback.track;
		if (track === undefined || track === null) {
			return;
		}

		// A position read while the engine holds another track would be applied to this one.
		if (audio.currentTrackId() !== track.id) {
			return;
		}

		const positionMs = audio.positionMs();
		if (!Number.isFinite(positionMs) || positionMs < 0) {
			return;
		}

		if (positionMs > 0) {
			consecutiveFailures = 0;
		}

		const seconds = positionMs / 1000;
		playback.updateProgress(
			track.duration > 0
				? Math.min(seconds, Math.max(0, track.duration - TRACK_END_MARGIN_SECONDS))
				: seconds,
		);
	};

	return {
		currentNativeTrack: () => {
			const trackId = audio.currentTrackId();
			if (trackId === '') {
				return null;
			}

			const positionMs = audio.positionMs();

			return {
				positionSeconds: Number.isFinite(positionMs) && positionMs > 0 ? positionMs / 1000 : 0,
				trackId,
			};
		},
		dispose: () => {
			unsubscribe?.();
			unsubscribe = null;
		},
		refresh,
		start: () => {
			unsubscribe = playback.subscribe(apply);
			apply();
		},
		tick: () => {
			// Batched so several buffered completions settle as one notification, rather than walking
			// the engine through every intermediate track.
			playback.runBatched(drain);

			if (waitingId !== null || waitingNextId !== null) {
				refresh();
			}

			if (seekPending()) {
				return;
			}

			readPosition();
		},
	};
}

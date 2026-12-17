import { type PlaybackStore, type PlayheadMove, PlayheadMoves } from '../stores/Playback';
import type { PendingScrobble, PlayDetails } from './ScrobbleService';

export type NativeAudioPlaybackEventAction = 'pause' | 'play' | '';

export interface NativeAudioCompletedEvent {
	finishedTrackId: string | null;
	isCompleted: boolean;
}

// native emits "completed:<trackId>" so JS can reconcile after being frozen across
// background transitions. bare "completed" (older builds) is a single-step advance
export function parseNativeAudioCompletedEvent(rawEvent: string): NativeAudioCompletedEvent {
	if (rawEvent === 'completed') {
		return {
			finishedTrackId: null,
			isCompleted: true,
		};
	}

	if (rawEvent.startsWith('completed:')) {
		const finishedTrackId = rawEvent.slice('completed:'.length).trim();
		return {
			finishedTrackId: finishedTrackId || null,
			isCompleted: true,
		};
	}

	return {
		finishedTrackId: null,
		isCompleted: false,
	};
}

// native emits "jumped:<trackId>" when it moves outside the normal forward advance
// (e.g. the notification's previous button). the id is the track now current
// 'internal' is never emitted by native: it marks a failure raised on the JS side of the
// bridge (a module call that threw), which is a bug rather than something to tell the user about
export type NativeAudioPlaybackErrorKind = 'internal' | 'network' | 'unknown' | 'unsupported';

export interface NativeAudioPlaybackError {
	kind: NativeAudioPlaybackErrorKind;
	message: string;
	trackId: string | null;
}

const NATIVE_AUDIO_PLAYBACK_ERROR_KINDS: Array<NativeAudioPlaybackErrorKind> = [
	'network',
	'unknown',
	'unsupported',
];

export function parseNativeAudioErrorEvent(rawEvent: string): NativeAudioPlaybackError | null {
	if (!rawEvent.startsWith('error:')) {
		return null;
	}

	// error:<kind>:<trackId>:<message> — the message is the remainder, so it may contain colons
	const body = rawEvent.slice('error:'.length);
	const kindEnd = body.indexOf(':');
	const trackIdEnd = kindEnd < 0 ? -1 : body.indexOf(':', kindEnd + 1);
	if (trackIdEnd < 0) {
		return {
			kind: 'unknown',
			message: body.trim(),
			trackId: null,
		};
	}

	const kind = body.slice(0, kindEnd).trim() as NativeAudioPlaybackErrorKind;
	const trackId = body.slice(kindEnd + 1, trackIdEnd).trim();

	return {
		kind: NATIVE_AUDIO_PLAYBACK_ERROR_KINDS.includes(kind) ? kind : 'unknown',
		message: body.slice(trackIdEnd + 1).trim(),
		trackId: trackId || null,
	};
}

export function parseNativeAudioJumpedEvent(rawEvent: string): string | null {
	if (!rawEvent.startsWith('jumped:')) {
		return null;
	}

	const trackId = rawEvent.slice('jumped:'.length).trim();
	return trackId || null;
}

export function playheadMoveFor(events: Array<string>): PlayheadMove {
	const finished = events.some((event) => parseNativeAudioCompletedEvent(event).isCompleted);
	const moved = events.some(
		(event) =>
			parseNativeAudioJumpedEvent(event) !== null || parseNativeAudioErrorEvent(event) !== null,
	);
	return finished && !moved ? PlayheadMoves.finished : PlayheadMoves.jumped;
}

export function parseNativePendingScrobbles(lines: string): Array<PendingScrobble> {
	const scrobbles: Array<PendingScrobble> = [];
	for (const line of lines.split('\n')) {
		const scrobble = line.startsWith('{') ? parseScrobbleLine(line) : parseTabScrobbleLine(line);
		if (scrobble) {
			scrobbles.push(scrobble);
		}
	}
	return scrobbles;
}

export function normalizeNativeAudioPlaybackEventAction(
	rawEvent: string,
): NativeAudioPlaybackEventAction {
	const event = rawEvent.trim().toLowerCase();
	if (event === 'pause-requested') {
		return 'pause';
	}
	if (event === 'play-requested') {
		return 'play';
	}

	return '';
}

export function applyNativeAudioPlaybackEventAction(
	playbackStore: PlaybackStore,
	action: NativeAudioPlaybackEventAction,
): void {
	if (action === 'pause') {
		if (playbackStore.isPlaying) {
			playbackStore.playPause();
		}
		return;
	}

	if (action === 'play') {
		if (!playbackStore.isPlaying) {
			playbackStore.playPause();
		}
	}
}

function parseScrobbleLine(line: string): PendingScrobble | null {
	let parsed: {
		details?: PlayDetails;
		playedAtMs?: unknown;
		playedMs?: unknown;
	};
	try {
		parsed = JSON.parse(line);
	} catch {
		return null;
	}

	const { details, playedAtMs, playedMs } = parsed;
	if (
		typeof details?.trackId !== 'string' ||
		details.trackId.length === 0 ||
		typeof playedAtMs !== 'number' ||
		!Number.isFinite(playedAtMs)
	) {
		return null;
	}

	return {
		details,
		line,
		playedAtMs,
		playedMs: typeof playedMs === 'number' ? playedMs : 0,
		trackId: details.trackId,
	};
}

// TODO: remove once no queue can still hold a line written before plays carried their details
function parseTabScrobbleLine(line: string): PendingScrobble | null {
	const [trackId, playedAt, played] = line.split('\t');
	const playedAtMs = Number(playedAt);
	if (!trackId || !playedAt || !Number.isFinite(playedAtMs)) {
		return null;
	}

	const playedMs = Number(played);
	return {
		line,
		playedAtMs,
		playedMs: Number.isFinite(playedMs) ? playedMs : 0,
		trackId,
	};
}

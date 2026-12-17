import { describe, expect, it } from 'bun:test';
import { PlaybackStore, PlayheadMoves } from '../stores/Playback';
import {
	applyNativeAudioPlaybackEventAction,
	normalizeNativeAudioPlaybackEventAction,
	parseNativeAudioCompletedEvent,
	parseNativeAudioErrorEvent,
	parseNativeAudioJumpedEvent,
	parseNativePendingScrobbles,
	playheadMoveFor,
} from './NativeAudioPlaybackEventSync';

describe('NativeAudioPlaybackEventSync', () => {
	it('normalizes pause interruption event', () => {
		expect(normalizeNativeAudioPlaybackEventAction(' pause-requested ')).toBe('pause');
		expect(normalizeNativeAudioPlaybackEventAction('completed')).toBe('');
	});

	it('parses a bare completed event without a track id', () => {
		expect(parseNativeAudioCompletedEvent('completed')).toEqual({
			finishedTrackId: null,
			isCompleted: true,
		});
	});

	it('parses the finished track id from a completed event', () => {
		expect(parseNativeAudioCompletedEvent('completed:abc123')).toEqual({
			finishedTrackId: 'abc123',
			isCompleted: true,
		});
	});

	it('treats a completed event with an empty id as bare', () => {
		expect(parseNativeAudioCompletedEvent('completed:')).toEqual({
			finishedTrackId: null,
			isCompleted: true,
		});
	});

	it('does not match other events', () => {
		expect(parseNativeAudioCompletedEvent('loaded').isCompleted).toBe(false);
		expect(parseNativeAudioCompletedEvent('error:completed').isCompleted).toBe(false);
		expect(parseNativeAudioCompletedEvent('').isCompleted).toBe(false);
	});

	it('parses the track id from a jumped event', () => {
		expect(parseNativeAudioJumpedEvent('jumped:abc123')).toBe('abc123');
	});

	it('returns null for jumped events without an id and other events', () => {
		expect(parseNativeAudioJumpedEvent('jumped:')).toBeNull();
		expect(parseNativeAudioJumpedEvent('completed:abc')).toBeNull();
		expect(parseNativeAudioJumpedEvent('')).toBeNull();
	});

	it('parses the kind, track id and message from an error event', () => {
		expect(parseNativeAudioErrorEvent('error:unsupported:abc123:cannot decode wmav2')).toEqual({
			kind: 'unsupported',
			message: 'cannot decode wmav2',
			trackId: 'abc123',
		});
	});

	it('keeps colons inside the error message intact', () => {
		expect(parseNativeAudioErrorEvent('error:network:abc123:HTTP 404: not found')).toEqual({
			kind: 'network',
			message: 'HTTP 404: not found',
			trackId: 'abc123',
		});
	});

	it('returns a null track id when the error event carries no track', () => {
		expect(parseNativeAudioErrorEvent('error:unknown::something broke')).toEqual({
			kind: 'unknown',
			message: 'something broke',
			trackId: null,
		});
	});

	it('falls back to the unknown kind for an unrecognized kind token', () => {
		expect(parseNativeAudioErrorEvent('error:banana:abc123:odd')).toEqual({
			kind: 'unknown',
			message: 'odd',
			trackId: 'abc123',
		});
	});

	it('tolerates an error event with no message', () => {
		expect(parseNativeAudioErrorEvent('error:unsupported:abc123:')).toEqual({
			kind: 'unsupported',
			message: '',
			trackId: 'abc123',
		});
	});

	it('returns null for events that are not errors', () => {
		expect(parseNativeAudioErrorEvent('completed:abc123')).toBeNull();
		expect(parseNativeAudioErrorEvent('loaded')).toBeNull();
		expect(parseNativeAudioErrorEvent('')).toBeNull();
	});

	it('pauses playback store on pause action only when playing', () => {
		const store = new PlaybackStore();
		store.playTracks(
			[
				{
					duration: 100,
					id: 'track-1',
					name: 'First',
				},
			],
			0,
		);

		applyNativeAudioPlaybackEventAction(store, 'pause');
		expect(store.isPlaying).toBe(false);

		applyNativeAudioPlaybackEventAction(store, 'pause');
		expect(store.isPlaying).toBe(false);
	});

	describe('playheadMoveFor', () => {
		it('treats natural ends as the track finishing by itself', () => {
			expect(
				playheadMoveFor([
					'completed:a',
					'pause-requested',
					'completed:b',
				]),
			).toBe(PlayheadMoves.finished);
		});

		it('treats a completion without a track id as finishing by itself', () => {
			expect(
				playheadMoveFor([
					'completed',
				]),
			).toBe(PlayheadMoves.finished);
		});

		it('treats a skip as a jump, even alongside a natural end', () => {
			expect(
				playheadMoveFor([
					'completed:a',
					'jumped:b',
				]),
			).toBe(PlayheadMoves.jumped);
		});

		it('treats a failed track as a jump', () => {
			expect(
				playheadMoveFor([
					'completed:a',
					'error:network:b:timed out',
				]),
			).toBe(PlayheadMoves.jumped);
		});

		it('treats no events as a jump', () => {
			expect(playheadMoveFor([])).toBe(PlayheadMoves.jumped);
		});
	});

	describe('parseNativePendingScrobbles', () => {
		const details = {
			durationSeconds: 184,
			serverId: 'server-1',
			trackId: 'a',
			trackName: 'A',
		};
		const line = `{"playedAtMs":1000,"playedMs":184000,"details":${JSON.stringify(details)}}`;

		it('reads each play with its details and the line it came from', () => {
			expect(parseNativePendingScrobbles(`${line}\n`)).toEqual([
				{
					details,
					line,
					playedAtMs: 1000,
					playedMs: 184000,
					trackId: 'a',
				},
			]);
		});

		it('reads a play queued before details were recorded', () => {
			expect(parseNativePendingScrobbles('a\t1000\t184000\n')).toEqual([
				{
					line: 'a\t1000\t184000',
					playedAtMs: 1000,
					playedMs: 184000,
					trackId: 'a',
				},
			]);
		});

		it('treats a play queued before the played time was recorded as 0', () => {
			expect(parseNativePendingScrobbles('a\t1000\n')).toEqual([
				{
					line: 'a\t1000',
					playedAtMs: 1000,
					playedMs: 0,
					trackId: 'a',
				},
			]);
		});

		it('keeps the plays around a line it cannot read', () => {
			const raw = [
				line,
				'{"playedAtMs":',
				'not-a-play',
				'b\t2000\t1000',
			].join('\n');

			expect(parseNativePendingScrobbles(raw).map((play) => play.line)).toEqual([
				line,
				'b\t2000\t1000',
			]);
		});

		it('reads nothing from an empty queue', () => {
			expect(parseNativePendingScrobbles('')).toEqual([]);
		});
	});
});

import { describe, expect, it } from 'bun:test';
import type { Track } from 'atolla_core/src/models/Track';
import { buildForYouMix } from './ForYouMix';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-19T12:00:00Z');

function daysAgo(days: number): string {
	return new Date(NOW - days * DAY_MS).toISOString().replace(/\.\d{3}Z$/, '.0000000Z');
}

function genres(...names: Array<string>): Track['genres'] {
	return names.map((name) => ({
		id: `genre-${name}`,
		name,
	}));
}

function ids(tracks: Array<Track>): Array<string> {
	return tracks.map((track) => track.id);
}

function makeTrack(id: string, overrides: Partial<Track> = {}): Track {
	return {
		duration: 180,
		id,
		name: id,
		...overrides,
	};
}

function build(
	tracks: Array<Track>,
	options: {
		limit?: number;
		random?: () => number;
	} = {},
) {
	return ids(
		buildForYouMix(tracks, {
			now: NOW,
			random: () => 0,
			...options,
		}),
	);
}

describe('buildForYouMix', () => {
	it('returns nothing when no download has been played', () => {
		const tracks = [
			makeTrack('never-played', {
				genres: genres('metal'),
			}),
			makeTrack('zero-plays', {
				genres: genres('metal'),
				playCount: 0,
			}),
		];

		expect(build(tracks)).toEqual([]);
	});

	it('starts with up to 20 seeds, most played first', () => {
		const tracks = Array.from(
			{
				length: 22,
			},
			(_, index) =>
				makeTrack(`played-${index + 1}`, {
					playCount: index + 1,
				}),
		);

		expect(build(tracks)).toEqual(
			Array.from(
				{
					length: 20,
				},
				(_, index) => `played-${22 - index}`,
			),
		);
	});

	it('fills with downloads that share the seeds genres, highest score first, and leaves out the rest', () => {
		const tracks = [
			makeTrack('seed', {
				genres: genres('metal', 'doom'),
				lastPlayedAt: daysAgo(0),
				playCount: 5,
			}),
			makeTrack('one-genre', {
				genres: genres('metal'),
			}),
			makeTrack('two-genres', {
				genres: genres('metal', 'doom'),
			}),
			makeTrack('other-genre', {
				genres: genres('jazz'),
			}),
			makeTrack('no-genres'),
		];

		expect(build(tracks)).toEqual([
			'seed',
			'two-genres',
			'one-genre',
		]);
	});

	it('ranks the genres of recently played seeds above more played ones', () => {
		const tracks = [
			makeTrack('metal-seed', {
				genres: genres('metal'),
				lastPlayedAt: daysAgo(365),
				playCount: 10,
			}),
			makeTrack('jazz-seed', {
				genres: genres('jazz'),
				lastPlayedAt: daysAgo(0),
				playCount: 2,
			}),
			makeTrack('metal-track', {
				genres: genres('metal'),
			}),
			makeTrack('jazz-track', {
				genres: genres('jazz'),
			}),
		];

		expect(build(tracks)).toEqual([
			'metal-seed',
			'jazz-seed',
			'jazz-track',
			'metal-track',
		]);
	});

	it('halves a seed weight every 30 days, and counts a seed with no date as 0.25', () => {
		const tracks = [
			makeTrack('seed-29-days', {
				genres: genres('a'),
				lastPlayedAt: daysAgo(29),
				playCount: 3,
			}),
			makeTrack('seed-undated', {
				genres: genres('b'),
				playCount: 2,
			}),
			makeTrack('seed-61-days', {
				genres: genres('c'),
				lastPlayedAt: daysAgo(61),
				playCount: 1,
			}),
			makeTrack('c-track', {
				genres: genres('c'),
			}),
			makeTrack('b-track', {
				genres: genres('b'),
			}),
			makeTrack('a-track', {
				genres: genres('a'),
			}),
		];

		expect(build(tracks)).toEqual([
			'seed-29-days',
			'seed-undated',
			'seed-61-days',
			'a-track',
			'b-track',
			'c-track',
		]);
	});

	it('counts a seed with an unreadable date as 0.25', () => {
		const tracks = [
			makeTrack('seed-59-days', {
				genres: genres('a'),
				lastPlayedAt: daysAgo(59),
				playCount: 3,
			}),
			makeTrack('seed-unreadable', {
				genres: genres('b'),
				lastPlayedAt: 'not a date',
				playCount: 2,
			}),
			makeTrack('seed-61-days', {
				genres: genres('c'),
				lastPlayedAt: daysAgo(61),
				playCount: 1,
			}),
			makeTrack('c-track', {
				genres: genres('c'),
			}),
			makeTrack('b-track', {
				genres: genres('b'),
			}),
			makeTrack('a-track', {
				genres: genres('a'),
			}),
		];

		expect(build(tracks).slice(3)).toEqual([
			'a-track',
			'b-track',
			'c-track',
		]);
	});

	it('shuffles downloads with the same score', () => {
		const tracks = [
			makeTrack('seed', {
				genres: genres('metal'),
				playCount: 1,
			}),
			makeTrack('first', {
				genres: genres('metal'),
			}),
			makeTrack('second', {
				genres: genres('metal'),
			}),
		];

		expect(
			build(tracks, {
				random: () => 0.9,
			}),
		).toEqual([
			'seed',
			'second',
			'first',
		]);
	});

	it('spreads the fill across albums', () => {
		const tracks = [
			makeTrack('seed', {
				genres: genres('metal', 'doom'),
				playCount: 1,
			}),
			makeTrack('album-a-1', {
				albumId: 'album-a',
				genres: genres('metal', 'doom'),
			}),
			makeTrack('album-a-2', {
				albumId: 'album-a',
				genres: genres('metal', 'doom'),
			}),
			makeTrack('album-b-1', {
				albumId: 'album-b',
				genres: genres('metal'),
			}),
		];

		expect(build(tracks)).toEqual([
			'seed',
			'album-a-1',
			'album-b-1',
			'album-a-2',
		]);
	});

	it('skips a download with the same title and artist as a track already in the mix', () => {
		const tracks = [
			makeTrack('seed', {
				artistName: 'Agriculture',
				genres: genres('metal'),
				name: 'Serenity',
				playCount: 1,
			}),
			makeTrack('seed-copy', {
				artistName: ' AGRICULTURE ',
				genres: genres('metal'),
				name: 'serenity ',
			}),
			makeTrack('flea', {
				artistName: 'Agriculture',
				genres: genres('metal'),
				name: 'Flea',
			}),
			makeTrack('flea-copy', {
				artistName: 'agriculture',
				genres: genres('metal'),
				name: 'FLEA',
			}),
		];

		expect(build(tracks)).toEqual([
			'seed',
			'flea',
		]);
	});

	it('allows at most 3 fill tracks per artist, not counting the seeds', () => {
		const tracks = [
			makeTrack('seed', {
				artistId: 'agriculture',
				genres: genres('metal'),
				playCount: 1,
			}),
			...[
				1,
				2,
				3,
				4,
			].map((number) =>
				makeTrack(`track-${number}`, {
					artistId: 'agriculture',
					genres: genres('metal'),
				}),
			),
		];

		expect(build(tracks)).toEqual([
			'seed',
			'track-1',
			'track-2',
			'track-3',
		]);
	});

	it('stops at the limit', () => {
		const tracks = [
			makeTrack('seed', {
				genres: genres('metal'),
				playCount: 1,
			}),
			...[
				1,
				2,
				3,
			].map((number) =>
				makeTrack(`track-${number}`, {
					genres: genres('metal'),
				}),
			),
		];

		expect(
			build(tracks, {
				limit: 3,
			}),
		).toEqual([
			'seed',
			'track-1',
			'track-2',
		]);
	});
});

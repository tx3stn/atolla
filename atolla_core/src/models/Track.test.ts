import { describe, expect, it } from 'bun:test';
import {
	sanitizeTracks,
	trackAndAlbumArtistIds,
	trackArtistNames,
	trackCreditedArtists,
	trackReleaseYear,
} from './Track';

const baseTrack = {
	duration: 180,
	id: 'abc123',
	name: 'My Track',
};

describe('sanitizeTracks', () => {
	it('returns the same array reference when all tracks are already valid', () => {
		const tracks = [
			baseTrack,
			{
				...baseTrack,
				id: 'def456',
				name: 'Another Track',
			},
		];
		expect(sanitizeTracks(tracks)).toBe(tracks);
	});

	it('returns a new array when a track has an empty name', () => {
		const bad = {
			...baseTrack,
			name: '',
		};
		const result = sanitizeTracks([
			bad,
		]);
		expect(result).not.toBe([
			bad,
		]);
		expect(result[0]?.name).toBe('Unknown');
	});

	it('normalises NaN duration to 0', () => {
		const bad = {
			...baseTrack,
			duration: Number.NaN,
		};
		const result = sanitizeTracks([
			bad,
		]);
		expect(result[0]?.duration).toBe(0);
	});

	it('normalises negative duration to 0', () => {
		const bad = {
			...baseTrack,
			duration: -10,
		};
		const result = sanitizeTracks([
			bad,
		]);
		expect(result[0]?.duration).toBe(0);
	});

	it('preserves zero duration', () => {
		const track = {
			...baseTrack,
			duration: 0,
		};
		expect(
			sanitizeTracks([
				track,
			])[0]?.duration,
		).toBe(0);
	});

	it('preserves a valid track object reference in a mixed array', () => {
		const good = {
			...baseTrack,
		};
		const bad = {
			...baseTrack,
			id: 'bad',
			name: '',
		};
		const result = sanitizeTracks([
			good,
			bad,
		]);
		expect(result[0]).toBe(good);
		expect(result[1]?.name).toBe('Unknown');
	});

	it('preserves undefined optional fields', () => {
		const result = sanitizeTracks([
			{
				...baseTrack,
			},
		]);
		expect(result[0]?.albumImageUrl).toBeUndefined();
		expect(result[0]?.artistName).toBeUndefined();
	});
});

describe('trackAndAlbumArtistIds', () => {
	it('lists the track artists, then any album artist not already listed', () => {
		expect(
			trackAndAlbumArtistIds({
				...baseTrack,
				albumArtistIds: [
					'artist-1',
					'artist-3',
				],
				artistIds: [
					'artist-1',
					'artist-2',
				],
			}),
		).toEqual([
			'artist-1',
			'artist-2',
			'artist-3',
		]);
	});

	it('falls back to the single artist when the track has no artist list', () => {
		expect(
			trackAndAlbumArtistIds({
				...baseTrack,
				albumArtistIds: [
					'artist-2',
				],
				artistId: 'artist-1',
			}),
		).toEqual([
			'artist-1',
			'artist-2',
		]);
	});

	it('keeps the track artist when the artist list leaves it out', () => {
		expect(
			trackAndAlbumArtistIds({
				...baseTrack,
				artistId: 'original-band',
				artistIds: [
					'covering-band',
				],
			}),
		).toEqual([
			'covering-band',
			'original-band',
		]);
	});

	it('drops empty ids', () => {
		expect(
			trackAndAlbumArtistIds({
				...baseTrack,
				albumArtistIds: [
					'',
				],
			}),
		).toEqual([]);
	});
});

describe('trackArtistNames', () => {
	it('joins two artists with an ampersand', () => {
		expect(
			trackArtistNames({
				...baseTrack,
				artistName: 'Artist One',
				artistNames: [
					'Artist One',
					'Artist Two',
				],
			}),
		).toBe('Artist One & Artist Two');
	});

	it('puts an ampersand between every artist', () => {
		expect(
			trackArtistNames({
				...baseTrack,
				artistNames: [
					'Artist One',
					'Artist Two',
					'Artist Three',
				],
			}),
		).toBe('Artist One & Artist Two & Artist Three');
	});

	it('falls back to the artist name when the track has no artist list', () => {
		expect(
			trackArtistNames({
				...baseTrack,
				artistName: 'Artist One',
			}),
		).toBe('Artist One');
	});

	it('falls back to the artist name when the artist list is empty', () => {
		expect(
			trackArtistNames({
				...baseTrack,
				artistName: 'Artist One',
				artistNames: [],
			}),
		).toBe('Artist One');
	});

	it('is undefined when the track has no artist', () => {
		expect(trackArtistNames(baseTrack)).toBeUndefined();
	});
});

describe('trackCreditedArtists', () => {
	it('pairs each artist id with its name in tag order', () => {
		expect(
			trackCreditedArtists({
				...baseTrack,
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
			}),
		).toEqual([
			{
				id: 'artist-1',
				name: 'Artist One',
			},
			{
				id: 'artist-2',
				name: 'Artist Two',
			},
		]);
	});

	it('gives an empty name when an artist id has no name', () => {
		expect(
			trackCreditedArtists({
				...baseTrack,
				artistIds: [
					'artist-1',
					'artist-2',
				],
				artistNames: [
					'Artist One',
				],
			}),
		).toEqual([
			{
				id: 'artist-1',
				name: 'Artist One',
			},
			{
				id: 'artist-2',
				name: '',
			},
		]);
	});

	it('falls back to the single artist when the track has no artist list', () => {
		expect(
			trackCreditedArtists({
				...baseTrack,
				artistId: 'artist-1',
				artistName: 'Artist One',
			}),
		).toEqual([
			{
				id: 'artist-1',
				name: 'Artist One',
			},
		]);
	});

	it('falls back to the single artist when the artist list is empty', () => {
		expect(
			trackCreditedArtists({
				...baseTrack,
				artistId: 'artist-1',
				artistIds: [],
				artistName: 'Artist One',
			}),
		).toEqual([
			{
				id: 'artist-1',
				name: 'Artist One',
			},
		]);
	});

	it('gives one entry with an empty id when the track has no artist', () => {
		expect(trackCreditedArtists(baseTrack)).toEqual([
			{
				id: '',
				name: '',
			},
		]);
	});
});

describe('trackReleaseYear', () => {
	it('prefers the explicit production year', () => {
		expect(
			trackReleaseYear({
				...baseTrack,
				productionYear: 1999,
			}),
		).toBe(1999);
	});

	it('falls back to the leading year of the release date', () => {
		expect(
			trackReleaseYear({
				...baseTrack,
				releaseDate: '2003-07-14T00:00:00Z',
			}),
		).toBe(2003);
	});

	it('returns null when neither production year nor release date is present', () => {
		expect(trackReleaseYear(baseTrack)).toBeNull();
	});

	it('returns null when the release date has no parseable year', () => {
		expect(
			trackReleaseYear({
				...baseTrack,
				releaseDate: 'unknown',
			}),
		).toBeNull();
	});
});

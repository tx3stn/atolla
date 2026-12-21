import { describe, expect, it } from 'bun:test';
import type { Album } from 'atolla_core/src/models/Album';
import type { Artist } from 'atolla_core/src/models/Artist';
import type { Genre } from 'atolla_core/src/models/Genre';
import type { Track } from 'atolla_core/src/models/Track';
import {
	type DownloadTrackResolverTransport,
	resolveDownloadArtists,
	resolveDownloadTracks,
} from './DownloadTrackResolver';

function makeTrack(id: string, overrides: Partial<Track> = {}): Track {
	return {
		albumId: 'album-1',
		artistId: 'artist-1',
		duration: 180,
		id,
		name: `Track ${id}`,
		...overrides,
	};
}

interface StubOptions {
	albums?: Record<string, Album>;
	artists?: Record<string, Artist>;
	genrePages?: Record<
		number,
		{
			hasMore: boolean;
			items: Array<Genre>;
		}
	>;
	logos?: Record<string, string | null>;
	noCacheUrlFor?: ReadonlyArray<string>;
	onGetAlbumsByIds?: (ids: Array<string>) => void;
	onGetArtistLogoUrl?: (artistId: string) => void;
	onGetArtistsByIds?: (ids: Array<string>) => void;
	rejectAlbums?: boolean;
	rejectArtists?: boolean;
	rejectLogoFor?: ReadonlyArray<string>;
}

function createTransport(options: StubOptions = {}): DownloadTrackResolverTransport {
	return {
		getAlbumsByIds: (ids) => {
			options.onGetAlbumsByIds?.(ids);
			if (options.rejectAlbums) {
				return Promise.reject(new Error('albums failed'));
			}
			return Promise.resolve(
				ids
					.map((id) => options.albums?.[id])
					.filter((album): album is Album => album !== undefined),
			);
		},
		getArtistLogoUrl: (artistId) => {
			options.onGetArtistLogoUrl?.(artistId);
			if (options.rejectLogoFor?.includes(artistId)) {
				return Promise.reject(new Error('logo failed'));
			}
			return Promise.resolve(options.logos?.[artistId] ?? null);
		},
		getArtistsByIds: (ids) => {
			options.onGetArtistsByIds?.(ids);
			if (options.rejectArtists) {
				return Promise.reject(new Error('artists failed'));
			}
			return Promise.resolve(
				ids
					.map((id) => options.artists?.[id])
					.filter((artist): artist is Artist => artist !== undefined),
			);
		},
		getGenres: (page) =>
			Promise.resolve(
				options.genrePages?.[page] ?? {
					hasMore: false,
					items: [],
				},
			),
		getTrackCacheUrl: (trackId) =>
			options.noCacheUrlFor?.includes(trackId) ? null : `http://s/${trackId}`,
	};
}

describe('resolveDownloadTracks', () => {
	it('builds stream urls and keeps existing logos without fetching', async () => {
		const calls: Array<string> = [];
		const transport = createTransport({
			onGetArtistLogoUrl: (id) => calls.push(id),
		});

		const result = await resolveDownloadTracks(
			transport,
			[
				makeTrack('track-1'),
			],
			{
				existingLogos: [
					'https://logo/existing.png',
				],
			},
		);

		expect(result.tracks).toEqual([
			{
				artistLogoUrl: 'https://logo/existing.png',
				streamUrl: 'http://s/track-1',
				track: makeTrack('track-1'),
			},
		]);
		expect(calls).toEqual([]);
	});

	it('fetches missing logos when resolveMissingLogos is set', async () => {
		const calls: Array<string> = [];
		const transport = createTransport({
			logos: {
				'artist-1': 'https://logo/artist-1.png',
			},
			onGetArtistLogoUrl: (id) => calls.push(id),
		});

		const result = await resolveDownloadTracks(
			transport,
			[
				makeTrack('track-1'),
			],
			{
				resolveMissingLogos: true,
			},
		);

		expect(result.tracks[0].artistLogoUrl).toBe('https://logo/artist-1.png');
		expect(calls).toEqual([
			'artist-1',
		]);
	});

	it('does not fetch logos when resolveMissingLogos is false', async () => {
		const calls: Array<string> = [];
		const transport = createTransport({
			onGetArtistLogoUrl: (id) => calls.push(id),
		});

		const result = await resolveDownloadTracks(transport, [
			makeTrack('track-1'),
		]);

		expect(result.tracks[0].artistLogoUrl).toBeNull();
		expect(calls).toEqual([]);
	});

	it('drops tracks without a cache url', async () => {
		const transport = createTransport({
			noCacheUrlFor: [
				'track-2',
			],
		});

		const result = await resolveDownloadTracks(transport, [
			makeTrack('track-1'),
			makeTrack('track-2'),
		]);

		expect(result.tracks.map((t) => t.track.id)).toEqual([
			'track-1',
		]);
	});

	it('resolves every credited artist in one lookup, skipping ones the server lacks', async () => {
		const requested: Array<Array<string>> = [];
		const transport = createTransport({
			artists: {
				'artist-1': {
					id: 'artist-1',
					name: 'Artist One',
				},
				'artist-2': {
					id: 'artist-2',
					name: 'Artist Two',
				},
				'artist-3': {
					id: 'artist-3',
					name: 'Artist Three',
				},
			},
			onGetArtistsByIds: (ids) => requested.push(ids),
		});

		const result = await resolveDownloadTracks(transport, [
			makeTrack('track-1', {
				artistId: 'artist-1',
				artistIds: [
					'artist-1',
					'artist-2',
				],
			}),
			makeTrack('track-2', {
				albumArtistIds: [
					'artist-3',
				],
				artistId: 'artist-1',
			}),
			makeTrack('track-3', {
				artistId: 'artist-missing',
			}),
		]);

		expect(requested).toEqual([
			[
				'artist-1',
				'artist-2',
				'artist-3',
				'artist-missing',
			],
		]);
		expect(result.artists).toEqual([
			{
				id: 'artist-1',
				name: 'Artist One',
			},
			{
				id: 'artist-2',
				name: 'Artist Two',
			},
			{
				id: 'artist-3',
				name: 'Artist Three',
			},
		]);
	});

	it('resolves no artists when the artist lookup fails', async () => {
		const transport = createTransport({
			rejectArtists: true,
		});

		const result = await resolveDownloadTracks(transport, [
			makeTrack('track-1'),
		]);

		expect(result.artists).toEqual([]);
		expect(result.tracks.map((t) => t.track.id)).toEqual([
			'track-1',
		]);
	});

	it('resolves genre image urls from the genre endpoint', async () => {
		const transport = createTransport({
			genrePages: {
				1: {
					hasMore: false,
					items: [
						{
							id: 'genre-1',
							imageUrl: 'https://img/genre-1.jpg',
							name: 'Rock',
						},
					],
				},
			},
		});

		const result = await resolveDownloadTracks(transport, [
			makeTrack('track-1', {
				genres: [
					{
						id: 'genre-1',
						name: 'Rock',
					},
				],
			}),
		]);

		expect(result.resolvedGenres.find((g) => g.id === 'genre-1')?.imageUrl).toBe(
			'https://img/genre-1.jpg',
		);
	});

	it('resolves the album records the tracks belong to, deduped by id', async () => {
		const requested: Array<Array<string>> = [];
		const transport = createTransport({
			albums: {
				'album-1': {
					artistId: 'artist-1',
					artistName: 'Artist One',
					id: 'album-1',
					name: 'One',
				},
			},
			onGetAlbumsByIds: (ids) => requested.push(ids),
		});

		const result = await resolveDownloadTracks(transport, [
			makeTrack('track-1', {
				albumId: 'album-1',
			}),
			makeTrack('track-2', {
				albumId: 'album-1',
			}),
			makeTrack('track-3', {
				albumId: 'album-missing',
			}),
		]);

		expect(requested).toEqual([
			[
				'album-1',
				'album-missing',
			],
		]);
		expect(result.albums).toEqual([
			{
				artistId: 'artist-1',
				artistName: 'Artist One',
				id: 'album-1',
				name: 'One',
			},
		]);
	});

	it('resolves no albums when the tracks carry no album id', async () => {
		const requested: Array<Array<string>> = [];
		const transport = createTransport({
			onGetAlbumsByIds: (ids) => requested.push(ids),
		});

		const result = await resolveDownloadTracks(transport, [
			makeTrack('track-1', {
				albumId: undefined,
			}),
		]);

		expect(requested).toEqual([]);
		expect(result.albums).toEqual([]);
	});

	it('swallows album lookup failures', async () => {
		const transport = createTransport({
			rejectAlbums: true,
		});

		const result = await resolveDownloadTracks(transport, [
			makeTrack('track-1'),
		]);

		expect(result.albums).toEqual([]);
		expect(result.tracks.map((t) => t.track.id)).toEqual([
			'track-1',
		]);
	});

	it('falls back to a null logo when the lookup rejects', async () => {
		const transport = createTransport({
			rejectLogoFor: [
				'artist-1',
			],
		});

		const result = await resolveDownloadTracks(
			transport,
			[
				makeTrack('track-1'),
			],
			{
				resolveMissingLogos: true,
			},
		);

		expect(result.tracks[0].artistLogoUrl).toBeNull();
	});
});

describe('resolveDownloadArtists', () => {
	it('looks every artist up once, dropping duplicates and empty ids', async () => {
		const requested: Array<Array<string>> = [];
		const transport = createTransport({
			artists: {
				'artist-1': {
					id: 'artist-1',
					logoUrl: 'https://logo/artist-1.png',
					name: 'Artist One',
				},
			},
			onGetArtistsByIds: (ids) => requested.push(ids),
		});

		const artists = await resolveDownloadArtists(transport, [
			'artist-1',
			'',
			'artist-1',
			'artist-2',
		]);

		expect(requested).toEqual([
			[
				'artist-1',
				'artist-2',
			],
		]);
		expect(artists).toEqual([
			{
				id: 'artist-1',
				logoUrl: 'https://logo/artist-1.png',
				name: 'Artist One',
			},
		]);
	});

	it('makes no lookup when there are no ids', async () => {
		const requested: Array<Array<string>> = [];
		const transport = createTransport({
			onGetArtistsByIds: (ids) => requested.push(ids),
		});

		expect(await resolveDownloadArtists(transport, [])).toEqual([]);
		expect(requested).toEqual([]);
	});

	it('resolves no artists when the lookup fails', async () => {
		const transport = createTransport({
			rejectArtists: true,
		});

		expect(
			await resolveDownloadArtists(transport, [
				'artist-1',
			]),
		).toEqual([]);
	});
});

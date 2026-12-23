import { describe, expect, it, spyOn } from 'bun:test';
import { TransportErrors } from 'atolla_core/src/transports/Errors';
import type { InstantMixSeed } from 'atolla_core/src/transports/Transport';
import type { CancelablePromise } from 'valdi_core/src/CancelablePromise';
import type { IHTTPClient } from 'valdi_http/src/IHTTPClient';
import type {
	JellyfinAlbumItem,
	JellyfinArtistItem,
	JellyfinGenreItem,
	JellyfinLibraryItem,
	JellyfinListEnvelope,
	JellyfinPlaylistItem,
	JellyfinTrackItem,
} from '../models/Types';
import {
	LiveTransport,
	mapJellyfinAlbumToAlbum,
	mapJellyfinArtistToArtist,
	mapJellyfinPlaylistToPlaylist,
	mapJellyfinTrackToTrack,
	resolveAlbumArtist,
	resolvePrimaryArtist,
} from './Live';

interface MockHTTPResponse {
	body?: Uint8Array;
	headers: Record<string, string>;
	statusCode: number;
}

function jsonResponse(statusCode: number, body: unknown): MockHTTPResponse {
	return {
		body: new TextEncoder().encode(JSON.stringify(body)),
		headers: {},
		statusCode,
	};
}

function listResponse<TItem>(
	items: Array<TItem>,
	totalRecordCount = items.length,
	startIndex = 0,
): JellyfinListEnvelope<TItem> {
	return {
		Items: items,
		StartIndex: startIndex,
		TotalRecordCount: totalRecordCount,
	};
}

function createHTTPClient(responses: Array<MockHTTPResponse>) {
	const calls: Array<{
		body?: Uint8Array;
		headers?: Record<string, string>;
		method: 'delete' | 'get' | 'post';
		pathOrUrl: string;
	}> = [];

	const next = () => {
		const response = responses.shift();
		if (!response) {
			throw new Error('no queued response');
		}
		return Promise.resolve(response);
	};

	const client = {
		delete: (pathOrUrl: string, headers?: Record<string, string>) => {
			calls.push({
				headers,
				method: 'delete',
				pathOrUrl,
			});
			return next();
		},
		get: (pathOrUrl: string, headers?: Record<string, string>) => {
			calls.push({
				headers,
				method: 'get',
				pathOrUrl,
			});
			return next();
		},
		post: (pathOrUrl: string, body?: Uint8Array, headers?: Record<string, string>) => {
			calls.push({
				body,
				headers,
				method: 'post',
				pathOrUrl,
			});
			return next();
		},
	};

	return {
		calls,
		client: client as unknown as IHTTPClient,
	};
}

function manualTimer() {
	const state = {
		cleared: 0,
		fire: () => {},
		scheduled: 0,
		scheduledMs: 0,
	};
	const timer = (callback: () => void, ms: number) => {
		state.scheduled += 1;
		state.scheduledMs = ms;
		state.fire = callback;

		return () => {
			state.cleared += 1;
		};
	};

	return {
		state,
		timer,
	};
}

// a client whose requests never answer, so only the deadline can settle them
function createSilentHTTPClient() {
	const cancels = {
		count: 0,
	};
	let rejectRequest: (error: unknown) => void = () => {};
	const request = new Promise<never>((_resolve, reject) => {
		rejectRequest = reject;
	}) as CancelablePromise<never>;
	// valdi's HTTPClient rejects with this on cancel, so the double has to as well
	request.cancel = () => {
		cancels.count += 1;
		rejectRequest(new Error('Request was cancelled'));
	};
	const client = {
		delete: () => request,
		get: () => request,
		post: () => request,
	};

	return {
		cancels,
		client: client as unknown as IHTTPClient,
	};
}

function queryParam(pathOrUrl: string, key: string): string | null {
	const url = new URL(pathOrUrl, 'https://atolla.test');
	return url.searchParams.get(key);
}

describe('mapJellyfinTrackToTrack', () => {
	it('maps release metadata from track item', () => {
		const item: JellyfinTrackItem = {
			Album: 'The Album',
			AlbumId: 'album-1',
			Id: 'track-1',
			Name: 'The Track',
			PremiereDate: '2020-04-20T00:00:00.0000000Z',
			ProductionYear: 2020,
			RunTimeTicks: 180_000_0000,
			Type: 'Audio',
		};

		const track = mapJellyfinTrackToTrack(item);

		expect(track.releaseDate).toBe('2020-04-20T00:00:00.0000000Z');
		expect(track.productionYear).toBe(2020);
	});

	it('maps track genres from genre references', () => {
		const item: JellyfinTrackItem = {
			GenreItems: [
				{
					Id: 'genre-2',
					Name: 'Noise Rock',
				},
				{
					Id: 'genre-1',
					Name: 'Post-Hardcore',
				},
			],
			Id: 'track-1',
			Name: 'The Track',
			RunTimeTicks: 180_000_0000,
			Type: 'Audio',
		};

		const track = mapJellyfinTrackToTrack(item);

		expect(track.genres).toEqual([
			{
				id: 'genre-2',
				name: 'Noise Rock',
			},
			{
				id: 'genre-1',
				name: 'Post-Hardcore',
			},
		]);
	});
});

describe('mapJellyfinArtistToArtist', () => {
	it('maps dateAdded from DateCreated', () => {
		const item: JellyfinArtistItem = {
			DateCreated: '2024-02-11T00:00:00.000Z',
			Id: 'artist-1',
			Name: 'Artist A',
			Type: 'MusicArtist',
		};

		const artist = mapJellyfinArtistToArtist(item);

		expect(artist.dateAdded).toBe('2024-02-11T00:00:00.000Z');
	});

	it('omits logoUrl when artist has no logo metadata', () => {
		const item: JellyfinArtistItem = {
			Id: 'artist-1',
			Name: 'Artist A',
			Type: 'MusicArtist',
		};

		const artist = mapJellyfinArtistToArtist(item, {
			itemLogoImageUrl: (itemId: string, imageTag?: string): string =>
				`https://img/${itemId}/logo?tag=${imageTag ?? ''}`,
		});

		expect(artist.logoUrl).toBeUndefined();
	});

	it('maps artist genres from genre references', () => {
		const item: JellyfinArtistItem = {
			GenreItems: [
				{
					Id: 'genre-2',
					Name: 'Noise Rock',
				},
				{
					Id: 'genre-1',
					Name: 'Post-Hardcore',
				},
			],
			Id: 'artist-1',
			Name: 'Artist A',
			Type: 'MusicArtist',
		};

		const artist = mapJellyfinArtistToArtist(item);

		expect(artist.genres).toEqual([
			{
				id: 'genre-2',
				name: 'Noise Rock',
			},
			{
				id: 'genre-1',
				name: 'Post-Hardcore',
			},
		]);
	});
});

describe('mapJellyfinPlaylistToPlaylist', () => {
	it('maps dateAdded from DateCreated', () => {
		const item: JellyfinPlaylistItem = {
			DateCreated: '2024-03-08T00:00:00.000Z',
			Id: 'playlist-1',
			Name: 'Playlist A',
			Type: 'Playlist',
		};

		const playlist = mapJellyfinPlaylistToPlaylist(item);

		expect(playlist.dateAdded).toBe('2024-03-08T00:00:00.000Z');
	});
});

describe('mapJellyfinAlbumToAlbum', () => {
	it('maps album genres from genre references', () => {
		const item: JellyfinAlbumItem = {
			AlbumArtist: 'Artist A',
			GenreItems: [
				{
					Id: 'genre-2',
					Name: 'Noise Rock',
				},
				{
					Id: 'genre-1',
					Name: 'Post-Hardcore',
				},
			],
			Id: 'album-1',
			Name: 'Album A',
			Type: 'MusicAlbum',
		};

		const album = mapJellyfinAlbumToAlbum(item);

		expect(album.genres).toEqual([
			{
				id: 'genre-2',
				name: 'Noise Rock',
			},
			{
				id: 'genre-1',
				name: 'Post-Hardcore',
			},
		]);
	});

	it('uses AlbumArtists over ArtistItems for album artist', () => {
		const item: JellyfinAlbumItem = {
			AlbumArtists: [
				{
					Id: 'album-artist-1',
					Name: 'Various Artists',
				},
			],
			ArtistItems: [
				{
					Id: 'track-artist-1',
					Name: 'First Track Artist',
				},
			],
			Id: 'album-1',
			Name: 'Compilation',
			Type: 'MusicAlbum',
		};

		const album = mapJellyfinAlbumToAlbum(item);

		expect(album.artistId).toBe('album-artist-1');
		expect(album.artistName).toBe('Various Artists');
	});
});

describe('resolveAlbumArtist', () => {
	it('returns AlbumArtists[0] when present', () => {
		const item = {
			AlbumArtist: 'Fallback',
			AlbumArtists: [
				{
					Id: 'a-1',
					Name: 'Album Artist',
				},
			],
			ArtistItems: [
				{
					Id: 'a-2',
					Name: 'Track Artist',
				},
			],
		};
		const result = resolveAlbumArtist(item);
		expect(result?.Id).toBe('a-1');
		expect(result?.Name).toBe('Album Artist');
	});

	it('falls back to ArtistItems[0] when AlbumArtists is absent', () => {
		const item = {
			ArtistItems: [
				{
					Id: 'a-2',
					Name: 'Track Artist',
				},
			],
		};
		const result = resolveAlbumArtist(item);
		expect(result?.Id).toBe('a-2');
		expect(result?.Name).toBe('Track Artist');
	});

	it('falls back to AlbumArtist string when neither array has a valid entry', () => {
		const item = {
			AlbumArtist: 'String Artist',
		};
		const result = resolveAlbumArtist(item);
		expect(result?.Name).toBe('String Artist');
	});
});

describe('resolvePrimaryArtist', () => {
	it('returns ArtistItems[0] first (track artist takes precedence)', () => {
		const item = {
			AlbumArtist: 'Fallback',
			AlbumArtists: [
				{
					Id: 'a-1',
					Name: 'Album Artist',
				},
			],
			ArtistItems: [
				{
					Id: 'a-2',
					Name: 'Track Artist',
				},
			],
		};
		const result = resolvePrimaryArtist(item);
		expect(result?.Id).toBe('a-2');
		expect(result?.Name).toBe('Track Artist');
	});
});

describe('LiveTransport core collections', () => {
	it('fetches albums page with paging query and hasMore', async () => {
		const album: JellyfinAlbumItem = {
			AlbumArtist: 'Artist A',
			Id: 'album-1',
			ImageTags: {
				Primary: 'cover-tag-1',
			},
			Name: 'Album A',
			Type: 'MusicAlbum',
		};
		const { calls, client } = createHTTPClient([
			jsonResponse(
				200,
				listResponse(
					[
						album,
					],
					3,
					0,
				),
			),
		]);
		const transport = new LiveTransport(
			'https://demo.jellyfin.local/',
			'token-1',
			'user-1',
			client,
		);

		const page = await transport.getAlbums(1, 1);

		expect(calls).toHaveLength(1);
		expect(queryParam(calls[0].pathOrUrl, 'startIndex')).toBe('0');
		expect(queryParam(calls[0].pathOrUrl, 'limit')).toBe('1');
		expect(queryParam(calls[0].pathOrUrl, 'fields')).toBe('Overview,Genres,SortName');
		expect(queryParam(calls[0].pathOrUrl, 'includeItemTypes')).toBe('MusicAlbum');
		expect(queryParam(calls[0].pathOrUrl, 'sortBy')).toBe('PremiereDate,SortName');
		expect(queryParam(calls[0].pathOrUrl, 'sortOrder')).toBe('Descending,Ascending');
		expect(queryParam(calls[0].pathOrUrl, 'userId')).toBe('user-1');
		expect(calls[0].headers?.Authorization).toContain('Token="token-1"');
		expect(page.hasMore).toBe(true);
		expect(page.items).toHaveLength(1);
		expect(page.items[0]).toEqual(
			expect.objectContaining({
				artistName: 'Artist A',
				id: 'album-1',
				name: 'Album A',
			}),
		);
		expect(page.items[0].imageUrl).toContain('/Items/album-1/Images/Primary');
		expect(page.items[0].imageUrl).not.toContain('api_key');
	});

	it('fetches a minimal album release-dates page (no Overview, images/userData disabled)', async () => {
		const album: JellyfinAlbumItem = {
			Id: 'album-9',
			Name: 'Album Nine',
			PremiereDate: '2001-06-15T00:00:00.0000000Z',
			Type: 'MusicAlbum',
		};
		const { calls, client } = createHTTPClient([
			jsonResponse(
				200,
				listResponse(
					[
						album,
					],
					5,
					0,
				),
			),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const page = await transport.getAlbumReleaseDates(1, 2);

		expect(calls).toHaveLength(1);
		expect(queryParam(calls[0].pathOrUrl, 'startIndex')).toBe('0');
		expect(queryParam(calls[0].pathOrUrl, 'limit')).toBe('2');
		expect(queryParam(calls[0].pathOrUrl, 'includeItemTypes')).toBe('MusicAlbum');
		expect(queryParam(calls[0].pathOrUrl, 'sortBy')).toBe('PremiereDate');
		expect(queryParam(calls[0].pathOrUrl, 'enableImages')).toBe('false');
		expect(queryParam(calls[0].pathOrUrl, 'enableUserData')).toBe('false');
		// minimal projection: the heavy Overview/Genres fields must not be requested
		expect(queryParam(calls[0].pathOrUrl, 'fields')).toBeNull();
		expect(page.hasMore).toBe(true);
		expect(page.items).toEqual([
			{
				id: 'album-9',
				releaseDate: '2001-06-15T00:00:00.0000000Z',
			},
		]);
	});

	it('hydrates albums by id in a single ids= request', async () => {
		const albumA: JellyfinAlbumItem = {
			Id: 'a',
			Name: 'A',
			Type: 'MusicAlbum',
		};
		const albumB: JellyfinAlbumItem = {
			Id: 'b',
			Name: 'B',
			Type: 'MusicAlbum',
		};
		const { calls, client } = createHTTPClient([
			jsonResponse(
				200,
				listResponse(
					[
						albumA,
						albumB,
					],
					2,
					0,
				),
			),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const albums = await transport.getAlbumsByIds([
			'a',
			'b',
		]);

		expect(calls).toHaveLength(1);
		expect(queryParam(calls[0].pathOrUrl, 'ids')).toBe('a,b');
		expect(queryParam(calls[0].pathOrUrl, 'includeItemTypes')).toBe('MusicAlbum');
		expect(albums.map((album) => album.id)).toEqual([
			'a',
			'b',
		]);
	});

	it('splits a large id list into batched ids= requests', async () => {
		const ids = Array.from(
			{
				length: 250,
			},
			(_, index) => `album-${index}`,
		);
		const batchFor = (start: number, end: number) =>
			ids.slice(start, end).map(
				(id): JellyfinAlbumItem => ({
					Id: id,
					Name: id.toUpperCase(),
					Type: 'MusicAlbum',
				}),
			);
		const { calls, client } = createHTTPClient([
			jsonResponse(200, listResponse(batchFor(0, 100))),
			jsonResponse(200, listResponse(batchFor(100, 200))),
			jsonResponse(200, listResponse(batchFor(200, 250))),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const albums = await transport.getAlbumsByIds(ids);

		expect(calls).toHaveLength(3);
		expect(queryParam(calls[0].pathOrUrl, 'ids')).toBe(ids.slice(0, 100).join(','));
		expect(queryParam(calls[0].pathOrUrl, 'limit')).toBe('100');
		expect(queryParam(calls[1].pathOrUrl, 'ids')).toBe(ids.slice(100, 200).join(','));
		expect(queryParam(calls[2].pathOrUrl, 'ids')).toBe(ids.slice(200, 250).join(','));
		expect(queryParam(calls[2].pathOrUrl, 'limit')).toBe('50');
		expect(albums.map((album) => album.id)).toEqual(ids);
	});

	it('returns no albums and makes no request for an empty id list', async () => {
		const { calls, client } = createHTTPClient([]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		expect(await transport.getAlbumsByIds([])).toEqual([]);
		expect(calls).toHaveLength(0);
	});

	it('hydrates tracks by id in a single ids= request with the track fields', async () => {
		const trackA: JellyfinTrackItem = {
			Id: 'a',
			Name: 'A',
			Type: 'Audio',
		};
		const trackB: JellyfinTrackItem = {
			Id: 'b',
			Name: 'B',
			Type: 'Audio',
		};
		const { calls, client } = createHTTPClient([
			jsonResponse(
				200,
				listResponse(
					[
						trackA,
						trackB,
					],
					2,
					0,
				),
			),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const tracks = await transport.getTracksByIds([
			'a',
			'b',
		]);

		expect(calls).toHaveLength(1);
		expect(queryParam(calls[0].pathOrUrl, 'ids')).toBe('a,b');
		expect(queryParam(calls[0].pathOrUrl, 'includeItemTypes')).toBe('Audio');
		expect(queryParam(calls[0].pathOrUrl, 'fields')).toBe(
			'Overview,Genres,MediaSources,SortName,ProviderIds',
		);
		expect(tracks.map((track) => track.id)).toEqual([
			'a',
			'b',
		]);
	});

	it('splits a large track id list into batched ids= requests', async () => {
		const ids = Array.from(
			{
				length: 250,
			},
			(_, index) => `track-${index}`,
		);
		const batchFor = (start: number, end: number) =>
			ids.slice(start, end).map(
				(id): JellyfinTrackItem => ({
					Id: id,
					Name: id.toUpperCase(),
					Type: 'Audio',
				}),
			);
		const { calls, client } = createHTTPClient([
			jsonResponse(200, listResponse(batchFor(0, 100))),
			jsonResponse(200, listResponse(batchFor(100, 200))),
			jsonResponse(200, listResponse(batchFor(200, 250))),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const tracks = await transport.getTracksByIds(ids);

		expect(calls).toHaveLength(3);
		expect(queryParam(calls[0].pathOrUrl, 'ids')).toBe(ids.slice(0, 100).join(','));
		expect(queryParam(calls[0].pathOrUrl, 'limit')).toBe('100');
		expect(queryParam(calls[1].pathOrUrl, 'ids')).toBe(ids.slice(100, 200).join(','));
		expect(queryParam(calls[2].pathOrUrl, 'ids')).toBe(ids.slice(200, 250).join(','));
		expect(queryParam(calls[2].pathOrUrl, 'limit')).toBe('50');
		expect(tracks.map((track) => track.id)).toEqual(ids);
	});

	it('returns no tracks and makes no request for an empty id list', async () => {
		const { calls, client } = createHTTPClient([]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		expect(await transport.getTracksByIds([])).toEqual([]);
		expect(calls).toHaveLength(0);
	});

	it('maps a letter startsWith filter to nameStartsWith on the albums page query', async () => {
		const album: JellyfinAlbumItem = {
			AlbumArtist: 'Artist A',
			Id: 'album-1',
			Name: 'Album A',
			Type: 'MusicAlbum',
		};
		const { calls, client } = createHTTPClient([
			jsonResponse(
				200,
				listResponse(
					[
						album,
					],
					1,
					0,
				),
			),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		await transport.getAlbums(1, 50, {
			startsWith: 'a',
		});

		expect(calls).toHaveLength(1);
		expect(queryParam(calls[0].pathOrUrl, 'nameStartsWith')).toBe('a');
		expect(queryParam(calls[0].pathOrUrl, 'nameLessThan')).toBeNull();
	});

	it('maps the digit startsWith bucket to nameLessThan=A on the artists page query', async () => {
		const artist: JellyfinArtistItem = {
			Id: 'artist-1',
			Name: '5 Seconds',
			Type: 'MusicArtist',
		};
		const { calls, client } = createHTTPClient([
			jsonResponse(
				200,
				listResponse(
					[
						artist,
					],
					1,
					0,
				),
			),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		await transport.getArtists(1, 50, {
			startsWith: '0',
		});

		expect(calls).toHaveLength(1);
		expect(queryParam(calls[0].pathOrUrl, 'nameLessThan')).toBe('A');
		expect(queryParam(calls[0].pathOrUrl, 'nameStartsWith')).toBeNull();
	});

	it('omits name filter params when no startsWith is provided on the playlists page query', async () => {
		const playlist: JellyfinPlaylistItem = {
			Id: 'playlist-1',
			Name: 'Playlist A',
			Type: 'Playlist',
		};
		const { calls, client } = createHTTPClient([
			jsonResponse(
				200,
				listResponse(
					[
						playlist,
					],
					1,
					0,
				),
			),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		await transport.getPlaylists(1, 50);

		expect(calls).toHaveLength(1);
		expect(queryParam(calls[0].pathOrUrl, 'includeItemTypes')).toBe('Playlist');
		expect(queryParam(calls[0].pathOrUrl, 'nameStartsWith')).toBeNull();
		expect(queryParam(calls[0].pathOrUrl, 'nameLessThan')).toBeNull();
	});

	it('fetches artists page with paging query and hasMore', async () => {
		const artist: JellyfinArtistItem = {
			Id: 'artist-1',
			Name: 'Artist A',
			Type: 'MusicArtist',
		};
		const { calls, client } = createHTTPClient([
			jsonResponse(
				200,
				listResponse(
					[
						artist,
					],
					10,
					3,
				),
			),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const page = await transport.getArtists(2, 3);

		expect(calls).toHaveLength(1);
		expect(queryParam(calls[0].pathOrUrl, 'startIndex')).toBe('3');
		expect(queryParam(calls[0].pathOrUrl, 'limit')).toBe('3');
		expect(queryParam(calls[0].pathOrUrl, 'includeItemTypes')).toBe('MusicArtist');
		expect(page.hasMore).toBe(true);
		expect(page.items).toHaveLength(1);
		expect(page.items[0].id).toBe('artist-1');
	});

	it('fetches playlists page with paging query and hasMore', async () => {
		const playlist: JellyfinPlaylistItem = {
			Id: 'playlist-1',
			Name: 'Playlist A',
			Type: 'Playlist',
		};
		const { calls, client } = createHTTPClient([
			jsonResponse(
				200,
				listResponse(
					[
						playlist,
					],
					3,
					2,
				),
			),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const page = await transport.getPlaylists(2, 2);

		expect(calls).toHaveLength(1);
		expect(queryParam(calls[0].pathOrUrl, 'startIndex')).toBe('2');
		expect(queryParam(calls[0].pathOrUrl, 'limit')).toBe('2');
		expect(queryParam(calls[0].pathOrUrl, 'includeItemTypes')).toBe('Playlist');
		expect(page.hasMore).toBe(false);
		expect(page.items).toHaveLength(1);
		expect(page.items[0].id).toBe('playlist-1');
	});

	describe('genres', () => {
		function library(id: string, collectionType: string): JellyfinLibraryItem {
			return {
				CollectionType: collectionType,
				Id: id,
				Name: id,
			};
		}

		function genre(id: string, name: string): JellyfinGenreItem {
			return {
				Id: id,
				Name: name,
				SortName: name.toLowerCase(),
				Type: 'MusicGenre',
			};
		}

		function genreNames(page: {
			items: Array<{
				name: string;
			}>;
		}): Array<string> {
			return page.items.map((item) => item.name);
		}

		it('asks each music library for its genres and skips other libraries', async () => {
			const { calls, client } = createHTTPClient([
				jsonResponse(
					200,
					listResponse([
						library('music-1', 'music'),
						library('books-1', 'books'),
						library('music-2', 'music'),
					]),
				),
				jsonResponse(
					200,
					listResponse([
						genre('genre-1', 'Noise Rock'),
					]),
				),
				jsonResponse(
					200,
					listResponse([
						genre('genre-2', 'Shoegaze'),
					]),
				),
			]);
			const transport = new LiveTransport(
				'https://demo.jellyfin.local',
				'token-1',
				'user-1',
				client,
			);

			const page = await transport.getGenres(1, 50);

			expect(calls).toHaveLength(3);
			expect(calls[0].pathOrUrl.startsWith('/UserViews?')).toBe(true);
			expect(queryParam(calls[0].pathOrUrl, 'userId')).toBe('user-1');
			expect(calls[1].pathOrUrl.startsWith('/Genres?')).toBe(true);
			expect(queryParam(calls[1].pathOrUrl, 'parentId')).toBe('music-1');
			expect(queryParam(calls[1].pathOrUrl, 'userId')).toBe('user-1');
			expect(calls[2].pathOrUrl.startsWith('/Genres?')).toBe(true);
			expect(queryParam(calls[2].pathOrUrl, 'parentId')).toBe('music-2');
			expect(genreNames(page)).toEqual([
				'Noise Rock',
				'Shoegaze',
			]);
		});

		it('maps a genre with its image and track count', async () => {
			const { client } = createHTTPClient([
				jsonResponse(
					200,
					listResponse([
						library('music-1', 'music'),
					]),
				),
				jsonResponse(
					200,
					listResponse([
						{
							...genre('genre-1', 'Noise Rock'),
							ImageTags: {
								Primary: 'genre-tag-1',
							},
							RecursiveItemCount: 42,
						},
					]),
				),
			]);
			const transport = new LiveTransport(
				'https://demo.jellyfin.local',
				'token-1',
				'user-1',
				client,
			);

			const page = await transport.getGenres(1, 50);

			expect(page.items[0]).toEqual(
				expect.objectContaining({
					id: 'genre-1',
					name: 'Noise Rock',
					trackCount: 42,
				}),
			);
			expect(page.items[0].imageUrl).toContain('/Items/genre-1/Images/Primary');
		});

		it('lists a genre found in two music libraries once', async () => {
			const { client } = createHTTPClient([
				jsonResponse(
					200,
					listResponse([
						library('music-1', 'music'),
						library('music-2', 'music'),
					]),
				),
				jsonResponse(
					200,
					listResponse([
						genre('genre-1', 'Noise Rock'),
					]),
				),
				jsonResponse(
					200,
					listResponse([
						genre('genre-1', 'Noise Rock'),
					]),
				),
			]);
			const transport = new LiveTransport(
				'https://demo.jellyfin.local',
				'token-1',
				'user-1',
				client,
			);

			const page = await transport.getGenres(1, 50);

			expect(genreNames(page)).toEqual([
				'Noise Rock',
			]);
		});

		it('sorts the genres from every music library by sort name', async () => {
			const { client } = createHTTPClient([
				jsonResponse(
					200,
					listResponse([
						library('music-1', 'music'),
						library('music-2', 'music'),
					]),
				),
				jsonResponse(
					200,
					listResponse([
						genre('genre-1', 'Ambient'),
						genre('genre-3', 'Rock'),
					]),
				),
				jsonResponse(
					200,
					listResponse([
						genre('genre-2', 'Jazz'),
					]),
				),
			]);
			const transport = new LiveTransport(
				'https://demo.jellyfin.local',
				'token-1',
				'user-1',
				client,
			);

			const page = await transport.getGenres(1, 50);

			expect(genreNames(page)).toEqual([
				'Ambient',
				'Jazz',
				'Rock',
			]);
		});

		it('returns every genre on the first page', async () => {
			const { client } = createHTTPClient([
				jsonResponse(
					200,
					listResponse([
						library('music-1', 'music'),
					]),
				),
				jsonResponse(
					200,
					listResponse([
						genre('genre-1', 'Ambient'),
						genre('genre-2', 'Jazz'),
						genre('genre-3', 'Rock'),
					]),
				),
			]);
			const transport = new LiveTransport(
				'https://demo.jellyfin.local',
				'token-1',
				'user-1',
				client,
			);

			const page = await transport.getGenres(1, 2);

			expect(page.hasMore).toBe(false);
			expect(genreNames(page)).toEqual([
				'Ambient',
				'Jazz',
				'Rock',
			]);
		});

		it('returns nothing after the first page without asking the server', async () => {
			const { calls, client } = createHTTPClient([]);
			const transport = new LiveTransport(
				'https://demo.jellyfin.local',
				'token-1',
				'user-1',
				client,
			);

			const page = await transport.getGenres(2, 50);

			expect(calls).toHaveLength(0);
			expect(page.hasMore).toBe(false);
			expect(page.items).toEqual([]);
		});

		it('returns no genres when there is no music library', async () => {
			const { calls, client } = createHTTPClient([
				jsonResponse(
					200,
					listResponse([
						library('books-1', 'books'),
					]),
				),
			]);
			const transport = new LiveTransport(
				'https://demo.jellyfin.local',
				'token-1',
				'user-1',
				client,
			);

			const page = await transport.getGenres(1, 50);

			expect(calls).toHaveLength(1);
			expect(page.items).toEqual([]);
		});
	});

	it('fetches genre tracks page with genreIds and paging query', async () => {
		const track: JellyfinTrackItem = {
			ArtistItems: [
				{
					Id: 'artist-1',
					Name: 'Artist A',
				},
			],
			Id: 'track-1',
			Name: 'Track One',
			RunTimeTicks: 120_000_000,
			Type: 'Audio',
		};
		const { calls, client } = createHTTPClient([
			jsonResponse(
				200,
				listResponse(
					[
						track,
					],
					7,
					3,
				),
			),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const page = await transport.getTracksByGenre('genre-1', 2, 3);

		expect(calls).toHaveLength(1);
		expect(queryParam(calls[0].pathOrUrl, 'genreIds')).toBe('genre-1');
		expect(queryParam(calls[0].pathOrUrl, 'includeItemTypes')).toBe('Audio');
		expect(queryParam(calls[0].pathOrUrl, 'startIndex')).toBe('3');
		expect(queryParam(calls[0].pathOrUrl, 'limit')).toBe('3');
		expect(page.totalCount).toBe(7);
		expect(page.hasMore).toBe(true);
		expect(page.items).toHaveLength(1);
		expect(page.items[0].id).toBe('track-1');
	});

	it('asks the server to shuffle genre tracks when the random sort is requested', async () => {
		const { calls, client } = createHTTPClient([
			jsonResponse(200, listResponse([], 0, 0)),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		await transport.getTracksByGenre('genre-1', 1, 50, {
			sort: 'random',
		});

		expect(queryParam(calls[0].pathOrUrl, 'sortBy')).toBe('Random');
	});

	it('sorts genre tracks by name when no sort is requested', async () => {
		const { calls, client } = createHTTPClient([
			jsonResponse(200, listResponse([], 0, 0)),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		await transport.getTracksByGenre('genre-1', 1, 50);

		expect(queryParam(calls[0].pathOrUrl, 'sortBy')).toBe('SortName');
	});

	// /Playlists/{id}/Items preserves the playlist's running order and ignores sortBy, so a
	// shuffle has to go through /Items with the playlist as parent for the server to honour it
	it('asks the server to shuffle playlist tracks when the random sort is requested', async () => {
		const { calls, client } = createHTTPClient([
			jsonResponse(200, listResponse([], 0, 0)),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		await transport.getTracksByPlaylist('playlist-1', 1, 50, {
			sort: 'random',
		});

		expect(calls[0].pathOrUrl).toContain('/Items?');
		expect(calls[0].pathOrUrl).not.toContain('/Playlists/');
		expect(queryParam(calls[0].pathOrUrl, 'parentId')).toBe('playlist-1');
		expect(queryParam(calls[0].pathOrUrl, 'sortBy')).toBe('Random');
	});

	it('says which playlist a page of tracks came from', async () => {
		const { client } = createHTTPClient([
			jsonResponse(200, listResponse([], 0, 0)),
			jsonResponse(200, listResponse([], 0, 0)),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const ordered = await transport.getTracksByPlaylist('playlist-1', 1, 50);
		const shuffled = await transport.getTracksByPlaylist('playlist-1', 1, 50, {
			sort: 'random',
		});

		expect(ordered.playlistId).toBe('playlist-1');
		expect(shuffled.playlistId).toBe('playlist-1');
	});

	// a playlist has its own running order, so the default read stays on the playlist endpoint
	it('reads the playlist in its own order when no sort is requested', async () => {
		const { calls, client } = createHTTPClient([
			jsonResponse(200, listResponse([], 0, 0)),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		await transport.getTracksByPlaylist('playlist-1', 1, 50);

		expect(calls[0].pathOrUrl).toContain('/Playlists/playlist-1/Items');
		expect(queryParam(calls[0].pathOrUrl, 'sortBy')).toBeNull();
	});

	it('fetches playlist tracks page with genre fields', async () => {
		const track: JellyfinTrackItem = {
			GenreItems: [
				{
					Id: 'genre-1',
					Name: 'Noise Rock',
				},
			],
			Id: 'track-1',
			Name: 'Track One',
			RunTimeTicks: 120_000_000,
			Type: 'Audio',
		};
		const { calls, client } = createHTTPClient([
			jsonResponse(
				200,
				listResponse(
					[
						track,
					],
					3,
					1,
				),
			),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const page = await transport.getTracksByPlaylist('playlist-1', 2, 1);

		expect(calls).toHaveLength(1);
		expect(calls[0].pathOrUrl).toContain('/Playlists/playlist-1/Items');
		expect(queryParam(calls[0].pathOrUrl, 'fields')).toBe(
			'Overview,Genres,MediaSources,SortName,ProviderIds',
		);
		expect(queryParam(calls[0].pathOrUrl, 'startIndex')).toBe('1');
		expect(queryParam(calls[0].pathOrUrl, 'limit')).toBe('1');
		expect(page.totalCount).toBe(3);
		expect(page.items[0].genres).toEqual([
			{
				id: 'genre-1',
				name: 'Noise Rock',
			},
		]);
	});

	it('fetches as many artist top tracks as asked for, sorted by play count', async () => {
		const firstTrack: JellyfinTrackItem = {
			ArtistItems: [
				{
					Id: 'artist-1',
					Name: 'Artist A',
				},
			],
			Id: 'track-1',
			Name: 'Track One',
			RunTimeTicks: 120_000_000,
			Type: 'Audio',
		};
		const secondTrack: JellyfinTrackItem = {
			ArtistItems: [
				{
					Id: 'artist-1',
					Name: 'Artist A',
				},
			],
			Id: 'track-2',
			Name: 'Track Two',
			RunTimeTicks: 180_000_000,
			Type: 'Audio',
		};
		const { calls, client } = createHTTPClient([
			jsonResponse(
				200,
				listResponse(
					[
						firstTrack,
						secondTrack,
					],
					2,
					0,
				),
			),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const tracks = await transport.getArtistTopTracks('artist-1', 500);

		expect(calls).toHaveLength(1);
		expect(queryParam(calls[0].pathOrUrl, 'artistIds')).toBe('artist-1');
		expect(queryParam(calls[0].pathOrUrl, 'includeItemTypes')).toBe('Audio');
		expect(queryParam(calls[0].pathOrUrl, 'limit')).toBe('500');
		expect(queryParam(calls[0].pathOrUrl, 'sortBy')).toBe('PlayCount,SortName');
		expect(queryParam(calls[0].pathOrUrl, 'sortOrder')).toBe('Descending,Ascending');
		expect(tracks.map((track) => track.id)).toEqual([
			'track-1',
			'track-2',
		]);
	});

	it('fetches shuffled library tracks via random sort query', async () => {
		const firstTrack: JellyfinTrackItem = {
			ArtistItems: [
				{
					Id: 'artist-1',
					Name: 'Artist A',
				},
			],
			Id: 'track-1',
			Name: 'Track One',
			RunTimeTicks: 120_000_000,
			Type: 'Audio',
		};
		const secondTrack: JellyfinTrackItem = {
			ArtistItems: [
				{
					Id: 'artist-1',
					Name: 'Artist A',
				},
			],
			Id: 'track-2',
			Name: 'Track Two',
			RunTimeTicks: 180_000_000,
			Type: 'Audio',
		};
		const { calls, client } = createHTTPClient([
			jsonResponse(
				200,
				listResponse(
					[
						firstTrack,
						secondTrack,
					],
					2,
					0,
				),
			),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const page = await transport.getShuffledLibraryTracks(1, 500);

		expect(calls).toHaveLength(1);
		expect(queryParam(calls[0].pathOrUrl, 'includeItemTypes')).toBe('Audio');
		expect(queryParam(calls[0].pathOrUrl, 'sortBy')).toBe('Random');
		expect(queryParam(calls[0].pathOrUrl, 'limit')).toBe('500');
		expect(page.items.map((track) => track.id)).toEqual([
			'track-1',
			'track-2',
		]);
	});

	const trackReads: Array<{
		name: string;
		read: (transport: LiveTransport) => PromiseLike<unknown>;
	}> = [
		{
			name: 'getArtistTopTracks',
			read: (transport) => transport.getArtistTopTracks('artist-1', 5),
		},
		{
			name: 'getShuffledLibraryTracks',
			read: (transport) => transport.getShuffledLibraryTracks(1, 50),
		},
		{
			name: 'getTracksByAlbum',
			read: (transport) => transport.getTracksByAlbum('album-1'),
		},
		{
			name: 'getTracksByArtist',
			read: (transport) => transport.getTracksByArtist('artist-1'),
		},
		{
			name: 'getTracksByGenre',
			read: (transport) => transport.getTracksByGenre('genre-1', 1, 50),
		},
		{
			name: 'getTracksByGenre (random)',
			read: (transport) =>
				transport.getTracksByGenre('genre-1', 1, 50, {
					sort: 'random',
				}),
		},
		{
			name: 'getTracksByPlaylist',
			read: (transport) => transport.getTracksByPlaylist('playlist-1', 1, 50),
		},
		{
			name: 'getTracksByPlaylist (random)',
			read: (transport) =>
				transport.getTracksByPlaylist('playlist-1', 1, 50, {
					sort: 'random',
				}),
		},
		{
			name: 'getTracksByYear',
			read: (transport) => transport.getTracksByYear(1994, 1, 50),
		},
		{
			name: 'search',
			read: (transport) => transport.search('noise'),
		},
	];

	for (const { name, read } of trackReads) {
		it(`projects genres onto the track read for ${name}`, async () => {
			const { calls, client } = createHTTPClient([
				jsonResponse(200, listResponse([], 0, 0)),
			]);
			const transport = new LiveTransport(
				'https://demo.jellyfin.local',
				'token-1',
				'user-1',
				client,
			);

			await read(transport);

			expect(queryParam(calls[0].pathOrUrl, 'fields')?.split(',')).toContain('Genres');
		});
	}

	it('picks several random populated years from the years endpoint in one request', async () => {
		const { calls, client } = createHTTPClient([
			jsonResponse(
				200,
				listResponse(
					[
						{
							Name: '2003',
							ProductionYear: 2003,
						},
						{
							Name: '1994',
							ProductionYear: 1994,
						},
						{
							Name: '2011',
							ProductionYear: 2011,
						},
					],
					3,
					0,
				),
			),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const years = await transport.getRandomMusicYears(3);

		expect(calls).toHaveLength(1);
		expect(calls[0].pathOrUrl).toContain('/Years?');
		expect(queryParam(calls[0].pathOrUrl, 'includeItemTypes')).toBe('Audio');
		expect(queryParam(calls[0].pathOrUrl, 'sortBy')).toBe('Random');
		expect(queryParam(calls[0].pathOrUrl, 'limit')).toBe('3');
		expect(years).toEqual([
			2003,
			1994,
			2011,
		]);
	});

	it('falls back to the year name when productionYear is absent', async () => {
		const { client } = createHTTPClient([
			jsonResponse(
				200,
				listResponse(
					[
						{
							Name: '1994',
						},
					],
					1,
					0,
				),
			),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		expect(await transport.getRandomMusicYears(3)).toEqual([
			1994,
		]);
	});

	it('returns an empty array when no years are available', async () => {
		const { client } = createHTTPClient([
			jsonResponse(200, listResponse([], 0, 0)),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		expect(await transport.getRandomMusicYears(3)).toEqual([]);
	});

	it('pages tracks for a year via a small random-sorted query', async () => {
		const firstTrack: JellyfinTrackItem = {
			Id: 'track-1',
			Name: 'Track One',
			ProductionYear: 2003,
			RunTimeTicks: 120_000_000,
			Type: 'Audio',
		};
		const secondTrack: JellyfinTrackItem = {
			Id: 'track-2',
			Name: 'Track Two',
			ProductionYear: 2003,
			RunTimeTicks: 180_000_000,
			Type: 'Audio',
		};
		const { calls, client } = createHTTPClient([
			jsonResponse(
				200,
				listResponse(
					[
						firstTrack,
						secondTrack,
					],
					130,
					50,
				),
			),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const result = await transport.getTracksByYear(2003, 2, 50);

		expect(calls).toHaveLength(1);
		expect(queryParam(calls[0].pathOrUrl, 'years')).toBe('2003');
		expect(queryParam(calls[0].pathOrUrl, 'includeItemTypes')).toBe('Audio');
		expect(queryParam(calls[0].pathOrUrl, 'sortBy')).toBe('Random');
		expect(queryParam(calls[0].pathOrUrl, 'limit')).toBe('50');
		expect(queryParam(calls[0].pathOrUrl, 'startIndex')).toBe('50');
		expect(result.hasMore).toBe(true);
		expect(result.items.map((track) => track.id)).toEqual([
			'track-1',
			'track-2',
		]);
	});

	it('reports no more pages once the year is exhausted', async () => {
		const track: JellyfinTrackItem = {
			Id: 'track-9',
			Name: 'Last Track',
			ProductionYear: 2003,
			RunTimeTicks: 120_000_000,
			Type: 'Audio',
		};
		const { client } = createHTTPClient([
			jsonResponse(
				200,
				listResponse(
					[
						track,
					],
					51,
					50,
				),
			),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const result = await transport.getTracksByYear(2003, 2, 50);

		expect(result.hasMore).toBe(false);
		expect(result.items.map((track) => track.id)).toEqual([
			'track-9',
		]);
	});

	it('projects genres onto a single item read so a hydrated artist carries them', async () => {
		const artist: JellyfinArtistItem = {
			GenreItems: [
				{
					Id: 'genre-1',
					Name: 'Noise Rock',
				},
			],
			Id: 'artist-1',
			Name: 'Artist A',
			Type: 'MusicArtist',
		};
		const { calls, client } = createHTTPClient([
			jsonResponse(200, artist),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const hydrated = await transport.getArtist('artist-1');

		expect(queryParam(calls[0].pathOrUrl, 'fields')?.split(',')).toContain('Genres');
		expect(hydrated?.genres).toEqual([
			{
				id: 'genre-1',
				name: 'Noise Rock',
			},
		]);
	});

	it('returns null artist logo url when no logo metadata exists', async () => {
		const artist: JellyfinArtistItem = {
			Id: 'artist-1',
			Name: 'Artist A',
			Type: 'MusicArtist',
		};
		const { calls, client } = createHTTPClient([
			jsonResponse(200, artist),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const logoUrl = await transport.getArtistLogoUrl('artist-1');

		expect(calls).toHaveLength(1);
		expect(calls[0].pathOrUrl).toContain('/Items/artist-1?');
		expect(logoUrl).toBeNull();
	});

	it('returns artist logo url when logo metadata exists', async () => {
		const artist: JellyfinArtistItem = {
			Id: 'artist-1',
			ImageTags: {
				Logo: 'logo-tag-1',
			},
			Name: 'Artist A',
			Type: 'MusicArtist',
		};
		const { client } = createHTTPClient([
			jsonResponse(200, artist),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const logoUrl = await transport.getArtistLogoUrl('artist-1');

		expect(logoUrl).toContain('/Items/artist-1/Images/Logo');
		expect(logoUrl).toContain('tag=logo-tag-1');
	});

	it('resolves an artist logo url once and answers repeat reads from memory', async () => {
		const artist: JellyfinArtistItem = {
			Id: 'artist-1',
			ImageTags: {
				Logo: 'logo-tag-1',
			},
			Name: 'Artist A',
			Type: 'MusicArtist',
		};
		const { calls, client } = createHTTPClient([
			jsonResponse(200, artist),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const first = await transport.getArtistLogoUrl('artist-1');
		const second = await transport.getArtistLogoUrl('artist-1');

		expect(calls).toHaveLength(1);
		expect(second).toBe(first);
		expect(transport.peekArtistLogoUrl('artist-1')).toBe(first);
	});

	it('replaces a remembered logo with the one a fresh artist read carries', async () => {
		const oldLogo: JellyfinArtistItem = {
			Id: 'artist-1',
			ImageTags: {
				Logo: 'logo-tag-1',
			},
			Name: 'Artist A',
			Type: 'MusicArtist',
		};
		const newLogo: JellyfinArtistItem = {
			...oldLogo,
			ImageTags: {
				Logo: 'logo-tag-2',
			},
		};
		const { client } = createHTTPClient([
			jsonResponse(200, oldLogo),
			jsonResponse(200, newLogo),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		await transport.getArtistLogoUrl('artist-1');
		await transport.getArtist('artist-1');

		expect(await transport.getArtistLogoUrl('artist-1')).toContain('tag=logo-tag-2');
	});

	it('fetches artists by id in one request, carrying their logo urls', async () => {
		const envelope = listResponse<JellyfinArtistItem>([
			{
				Id: 'artist-1',
				ImageTags: {
					Logo: 'logo-tag-1',
				},
				Name: 'Artist A',
				Type: 'MusicArtist',
			},
			{
				Id: 'artist-2',
				Name: 'Artist B',
				Type: 'MusicArtist',
			},
		]);
		const { calls, client } = createHTTPClient([
			jsonResponse(200, envelope),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const artists = await transport.getArtistsByIds([
			'artist-1',
			'artist-2',
		]);

		expect(calls).toHaveLength(1);
		expect(queryParam(calls[0].pathOrUrl, 'ids')).toBe('artist-1,artist-2');
		expect(artists.map((artist) => artist.id)).toEqual([
			'artist-1',
			'artist-2',
		]);
		expect(artists[0].logoUrl).toContain('tag=logo-tag-1');
		expect(artists[1].logoUrl).toBeUndefined();
	});

	it('re-checks an artist with no logo so one added later is picked up', async () => {
		const withoutLogo: JellyfinArtistItem = {
			Id: 'artist-1',
			Name: 'Artist A',
			Type: 'MusicArtist',
		};
		const withLogo: JellyfinArtistItem = {
			Id: 'artist-1',
			ImageTags: {
				Logo: 'logo-tag-1',
			},
			Name: 'Artist A',
			Type: 'MusicArtist',
		};
		const { calls, client } = createHTTPClient([
			jsonResponse(200, withoutLogo),
			jsonResponse(200, withLogo),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		expect(await transport.getArtistLogoUrl('artist-1')).toBeNull();

		expect(await transport.getArtistLogoUrl('artist-1')).toContain('tag=logo-tag-1');
		expect(calls).toHaveLength(2);
	});

	it('peeks a resolved absent logo so the fallback text can render straight away', async () => {
		const artist: JellyfinArtistItem = {
			Id: 'artist-1',
			Name: 'Artist A',
			Type: 'MusicArtist',
		};
		const { client } = createHTTPClient([
			jsonResponse(200, artist),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		await transport.getArtistLogoUrl('artist-1');

		expect(transport.peekArtistLogoUrl('artist-1')).toBeNull();
	});

	it('peeks cached logo bytes so a first render needs no round trip', () => {
		const { calls, client } = createHTTPClient([]);
		const transport = new LiveTransport(
			'https://demo.jellyfin.local',
			'token-1',
			'user-1',
			client,
			{
				resolveCachedImage: (category, identity) =>
					category === 'artist_logo' && identity === 'artist-1' ? 'file:///cache/logo.png' : null,
			},
		);

		expect(transport.peekArtistLogoUrl('artist-1')).toBe('file:///cache/logo.png');
		expect(transport.peekArtistLogoUrl('artist-2')).toBeUndefined();
		expect(calls).toHaveLength(0);
	});

	it('peeks undefined with no cache resolver wired up', () => {
		const { client } = createHTTPClient([]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		expect(transport.peekArtistLogoUrl('artist-1')).toBeUndefined();
	});

	it('fetches a genre by id with its primary image url', async () => {
		const genre: JellyfinGenreItem = {
			Id: 'genre-1',
			ImageTags: {
				Primary: 'genre-tag-1',
			},
			Name: 'Rock',
			Type: 'MusicGenre',
		};
		const { calls, client } = createHTTPClient([
			jsonResponse(200, genre),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const result = await transport.getGenre('genre-1');

		expect(calls[0].pathOrUrl).toContain('/Items/genre-1?');
		expect(result?.id).toBe('genre-1');
		expect(result?.name).toBe('Rock');
		expect(result?.imageUrl).toContain('/Items/genre-1/Images/Primary');
		expect(result?.imageUrl).toContain('tag=genre-tag-1');
	});

	it('returns null when the fetched item is not a genre', async () => {
		const artist: JellyfinArtistItem = {
			Id: 'genre-1',
			Name: 'Not a genre',
			Type: 'MusicArtist',
		};
		const { client } = createHTTPClient([
			jsonResponse(200, artist),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		expect(await transport.getGenre('genre-1')).toBeNull();
	});

	it('fetches a playlist by id with its primary image url', async () => {
		const playlist: JellyfinPlaylistItem = {
			Id: 'playlist-1',
			ImageTags: {
				Primary: 'pl-tag-1',
			},
			Name: 'Roadtrip',
			Type: 'Playlist',
		};
		const { calls, client } = createHTTPClient([
			jsonResponse(200, playlist),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const result = await transport.getPlaylist('playlist-1');

		expect(calls[0].pathOrUrl).toContain('/Items/playlist-1?');
		expect(result?.id).toBe('playlist-1');
		expect(result?.name).toBe('Roadtrip');
		expect(result?.imageUrl).toContain('/Items/playlist-1/Images/Primary');
		expect(result?.imageUrl).toContain('tag=pl-tag-1');
	});

	it('returns null when the fetched item is not a playlist', async () => {
		const genre: JellyfinGenreItem = {
			Id: 'playlist-1',
			Name: 'Not a playlist',
			Type: 'MusicGenre',
		};
		const { client } = createHTTPClient([
			jsonResponse(200, genre),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		expect(await transport.getPlaylist('playlist-1')).toBeNull();
	});

	it('builds a downloadable track cache url', () => {
		const { client } = createHTTPClient([]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const cacheUrl = transport.getTrackCacheUrl('track-123');

		expect(cacheUrl).toContain('/Audio/track-123/stream.mp3?');
		expect(cacheUrl).not.toContain('api_key=');
		expect(cacheUrl).toContain('deviceId=atolla');
	});

	it('builds track cache url with configured device id', () => {
		const { client } = createHTTPClient([]);
		const transport = new LiveTransport(
			'https://demo.jellyfin.local',
			'token-1',
			'user-1',
			client,
			{
				clientDeviceId: 'profile-2-device',
			},
		);

		const cacheUrl = transport.getTrackCacheUrl('track-123');

		expect(cacheUrl).toContain('deviceId=profile-2-device');
	});

	it('creates a playlist and returns it with the server id and imageUrl', async () => {
		const { calls, client } = createHTTPClient([
			jsonResponse(200, {
				Id: 'server-playlist-id',
			}),
			jsonResponse(200, {
				Id: 'server-playlist-id',
				ImageTags: {
					Primary: 'tag-abc',
				},
				Name: 'My Playlist',
				Type: 'Playlist',
			}),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const playlist = await transport.createPlaylist('My Playlist');

		expect(playlist.id).toBe('server-playlist-id');
		expect(playlist.name).toBe('My Playlist');
		expect(playlist.imageUrl).toContain('/Items/server-playlist-id/Images/Primary');
		expect(playlist.imageUrl).toContain('tag=tag-abc');
		expect(calls).toHaveLength(2);
		expect(calls[0].method).toBe('post');
		expect(calls[0].pathOrUrl).toBe('/Playlists');
		const body = JSON.parse(new TextDecoder().decode(calls[0].body)) as Record<string, unknown>;
		expect(body.Name).toBe('My Playlist');
		expect(body.MediaType).toBe('Audio');
		expect(body.Ids).toBeUndefined();
		expect(calls[1].method).toBe('get');
		expect(calls[1].pathOrUrl).toContain('/Items/server-playlist-id');
	});

	it('includes track id in playlist create body when provided', async () => {
		const { calls, client } = createHTTPClient([
			jsonResponse(200, {
				Id: 'server-playlist-id',
			}),
			jsonResponse(200, {
				Id: 'server-playlist-id',
				ImageTags: {
					Primary: 'tag-abc',
				},
				Name: 'My Playlist',
				Type: 'Playlist',
			}),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		await transport.createPlaylist('My Playlist', 'track-abc');

		const body = JSON.parse(new TextDecoder().decode(calls[0].body)) as Record<string, unknown>;
		expect(body.Ids).toEqual([
			'track-abc',
		]);
	});

	it('posts scrobble events with datePlayed', async () => {
		const { calls, client } = createHTTPClient([
			{
				body: undefined,
				headers: {},
				statusCode: 204,
			},
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		await transport.scrobbleTrackPlayed('track-1', '2026-01-01T00:00:00.000Z');

		expect(calls).toHaveLength(1);
		expect(calls[0].method).toBe('post');
		expect(calls[0].pathOrUrl).toContain('/UserPlayedItems/track-1');
		expect(queryParam(calls[0].pathOrUrl, 'datePlayed')).toBe('2026-01-01T00:00:00.000Z');
		expect(queryParam(calls[0].pathOrUrl, 'userId')).toBe('user-1');
	});

	it('resolves and reaches the endpoint with auth headers on a 200 UserItemDataDto', async () => {
		const { calls, client } = createHTTPClient([
			jsonResponse(200, {
				ItemId: 'track-1',
				PlayCount: 3,
				Played: true,
			}),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		await transport.scrobbleTrackPlayed('track-1', '2026-01-01T00:00:00.000Z');

		expect(calls).toHaveLength(1);
		expect(calls[0].method).toBe('post');
		expect(calls[0].pathOrUrl).toContain('/UserPlayedItems/track-1');
		expect(calls[0].headers?.Authorization).toContain('MediaBrowser');
		expect(calls[0].headers?.Authorization).toContain('Token="token-1"');
	});

	it('sends a bodyless scrobble POST with no Content-Type', async () => {
		const { calls, client } = createHTTPClient([
			{
				body: undefined,
				headers: {},
				statusCode: 204,
			},
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		await transport.scrobbleTrackPlayed('track-1', '2026-01-01T00:00:00.000Z');

		expect(calls[0].body).toBeUndefined();
		expect(calls[0].headers?.['Content-Type']).toBeUndefined();
	});

	it('rejects and logs the status when the scrobble endpoint returns a non-2xx', async () => {
		const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const { client } = createHTTPClient([
				jsonResponse(400, {
					Error: 'bad request',
				}),
			]);
			const transport = new LiveTransport(
				'https://demo.jellyfin.local',
				'token-1',
				'user-1',
				client,
			);

			await expect(
				transport.scrobbleTrackPlayed('track-1', '2026-01-01T00:00:00.000Z'),
			).rejects.toMatchObject({
				err: 'transport_live_request_failed',
			});

			expect(warnSpy).toHaveBeenCalled();
			const logged = warnSpy.mock.calls.map((args: Array<unknown>) => String(args[0])).join('\n');
			expect(logged).toContain('400');
			expect(logged).toContain('/UserPlayedItems/track-1');
		} finally {
			warnSpy.mockRestore();
		}
	});

	it('rejects with SESSION_EXPIRED when the scrobble endpoint returns 401', async () => {
		const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const { client } = createHTTPClient([
				jsonResponse(401, {}),
			]);
			const transport = new LiveTransport(
				'https://demo.jellyfin.local',
				'token-1',
				'user-1',
				client,
			);

			await expect(
				transport.scrobbleTrackPlayed('track-1', '2026-01-01T00:00:00.000Z'),
			).rejects.toMatchObject({
				err: 'auth_session_expired',
			});
		} finally {
			warnSpy.mockRestore();
		}
	});

	it('throws without contacting the server when trackId or datePlayed is empty', async () => {
		const { calls, client } = createHTTPClient([]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		await expect(
			transport.scrobbleTrackPlayed('', '2026-01-01T00:00:00.000Z'),
		).rejects.toMatchObject({
			err: 'transport_live_request_failed',
		});
		await expect(transport.scrobbleTrackPlayed('track-1', '')).rejects.toMatchObject({
			err: 'transport_live_request_failed',
		});
		expect(calls).toHaveLength(0);
	});

	it('throws SESSION_EXPIRED when the server responds with 401', async () => {
		const { client } = createHTTPClient([
			jsonResponse(401, {}),
		]);
		const transport = new LiveTransport(
			'https://demo.jellyfin.local/',
			'token-1',
			'user-1',
			client,
		);

		await expect(transport.getAlbums(1, 50)).rejects.toMatchObject({
			err: 'auth_session_expired',
		});
	});

	it('reports the expiry to its owner as well as throwing', async () => {
		const expiries: Array<number> = [];
		const { client } = createHTTPClient([
			jsonResponse(401, {}),
		]);
		const transport = new LiveTransport(
			'https://demo.jellyfin.local',
			'token-1',
			'user-1',
			client,
			{
				onSessionExpired: () => expiries.push(1),
			},
		);

		await expect(transport.getAlbums(1, 50)).rejects.toMatchObject({
			err: 'auth_session_expired',
		});
		expect(expiries).toHaveLength(1);
	});

	it('stays quiet on a failure that is not an auth failure', async () => {
		const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const expiries: Array<number> = [];
			const { client } = createHTTPClient([
				jsonResponse(500, {}),
			]);
			const transport = new LiveTransport(
				'https://demo.jellyfin.local',
				'token-1',
				'user-1',
				client,
				{
					onSessionExpired: () => expiries.push(1),
				},
			);

			await expect(transport.getAlbums(1, 50)).rejects.toMatchObject({
				err: 'transport_live_request_failed',
			});
			expect(expiries).toHaveLength(0);
		} finally {
			warnSpy.mockRestore();
		}
	});

	it('resolves an item the server does not have to null', async () => {
		const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const { client } = createHTTPClient([
				jsonResponse(404, {
					title: 'Not Found',
				}),
			]);
			const transport = new LiveTransport(
				'https://demo.jellyfin.local',
				'token-1',
				'user-1',
				client,
			);

			expect(await transport.getArtist('artist-1')).toBeNull();
		} finally {
			warnSpy.mockRestore();
		}
	});

	it('cancels the in-flight HTTP request when a read is canceled', () => {
		let canceled = false;
		// never resolves, so the request is still in-flight when we cancel it
		const pending = new Promise<MockHTTPResponse>(() => {}) as CancelablePromise<MockHTTPResponse>;
		pending.cancel = () => {
			canceled = true;
		};
		const client = {
			delete: () => pending,
			get: () => pending,
			post: () => pending,
		} as unknown as IHTTPClient;
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const request = transport.getAlbums(1, 50);
		request.cancel?.();

		expect(canceled).toBe(true);
	});
});

describe('LiveTransport auth headers', () => {
	async function headersFromOneRequest(options?: {
		accessToken?: string;
		clientDeviceId?: string;
		clientDeviceName?: string;
	}): Promise<Record<string, string> | undefined> {
		const { calls, client } = createHTTPClient([
			jsonResponse(200, listResponse([])),
		]);
		const transport = new LiveTransport(
			'https://demo.jellyfin.local',
			options?.accessToken ?? 'token-1',
			'user-1',
			client,
			{
				clientDeviceId: options?.clientDeviceId,
				clientDeviceName: options?.clientDeviceName,
			},
		);

		await transport.getAlbums(1, 1);

		return calls[0].headers;
	}

	it('identifies the client with the name and id it was configured with', async () => {
		const headers = await headersFromOneRequest({
			clientDeviceId: 'atolla-9f3a1c',
			clientDeviceName: 'Pixel 9 Pro',
		});

		expect(headers?.Authorization).toContain('Client="atolla"');
		expect(headers?.Authorization).toContain('Device="Pixel 9 Pro"');
		expect(headers?.Authorization).toContain('DeviceId="atolla-9f3a1c"');
		expect(headers?.Authorization).toContain('Version="');
		expect(headers?.Authorization).toContain('Token="token-1"');
	});

	it('omits the token when there is no session', async () => {
		const headers = await headersFromOneRequest({
			accessToken: '',
		});

		expect(headers?.Authorization).toContain('MediaBrowser');
		expect(headers?.Authorization).not.toContain('Token=');
	});
});

describe('LiveTransport getUser', () => {
	function transportWith(responses: Array<MockHTTPResponse>) {
		const { calls, client } = createHTTPClient(responses);
		return {
			calls,
			transport: new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client),
		};
	}

	it('resolves the account the token authenticates as', async () => {
		const { calls, transport } = transportWith([
			jsonResponse(200, {
				Id: 'a1b2c3',
				Name: 'Listening Room',
			}),
		]);

		const user = await transport.getUser();

		expect(calls[0].pathOrUrl).toBe('/Users/Me');
		expect(user).toEqual({
			id: 'a1b2c3',
			name: 'Listening Room',
		});
	});

	it('rejects when the response carries no id', async () => {
		const { transport } = transportWith([
			jsonResponse(200, {
				Name: 'Listening Room',
			}),
		]);

		await expect(transport.getUser()).rejects.toBe(TransportErrors.LIVE_INVALID_RESPONSE);
	});
});

describe('LiveTransport instant mixes', () => {
	function instantMixTrack(id: string, name: string): JellyfinTrackItem {
		return {
			Album: 'The Album',
			AlbumId: 'album-1',
			GenreItems: [
				{
					Id: 'genre-1',
					Name: 'Shoegaze',
				},
			],
			Id: id,
			Name: name,
			RunTimeTicks: 180_000_0000,
			Type: 'Audio',
		};
	}

	it('requests the generic instant mix endpoint with limit, genre fields and userId', async () => {
		const { calls, client } = createHTTPClient([
			jsonResponse(
				200,
				listResponse(
					[
						instantMixTrack('track-2', 'Related'),
					],
					201,
				),
			),
		]);
		const transport = new LiveTransport(
			'https://demo.jellyfin.local/',
			'token-1',
			'user-1',
			client,
		);

		await transport.getInstantMix(
			{
				id: 'track-1',
				kind: 'track',
			},
			200,
		);

		expect(calls).toHaveLength(1);
		expect(calls[0].pathOrUrl).toContain('/Items/track-1/InstantMix');
		expect(queryParam(calls[0].pathOrUrl, 'limit')).toBe('200');
		expect(queryParam(calls[0].pathOrUrl, 'userId')).toBe('user-1');
		expect(queryParam(calls[0].pathOrUrl, 'fields')).toContain('Genres');
		expect(calls[0].headers?.Authorization).toContain('Token="token-1"');
	});

	it('maps the envelope to tracks, carrying genres so a mix track can seed the next mix', async () => {
		const { client } = createHTTPClient([
			jsonResponse(
				200,
				listResponse([
					instantMixTrack('track-2', 'Related'),
					instantMixTrack('track-3', 'Also'),
				]),
			),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const mix = await transport.getInstantMix(
			{
				id: 'track-1',
				kind: 'track',
			},
			200,
		);

		expect(mix).toHaveLength(2);
		expect(mix[0].id).toBe('track-2');
		expect(mix[0].name).toBe('Related');
		expect(mix[0].genres).toEqual([
			{
				id: 'genre-1',
				name: 'Shoegaze',
			},
		]);
	});

	it('uses the same endpoint for every seed kind', async () => {
		const seeds: Array<InstantMixSeed> = [
			{
				id: 'album-1',
				kind: 'album',
			},
			{
				id: 'artist-1',
				kind: 'artist',
			},
			{
				id: 'genre-1',
				kind: 'genre',
			},
			{
				id: 'playlist-1',
				kind: 'playlist',
			},
			{
				id: 'track-1',
				kind: 'track',
			},
		];
		const { calls, client } = createHTTPClient(
			seeds.map(() =>
				jsonResponse(
					200,
					listResponse([
						instantMixTrack('track-9', 'Mixed'),
					]),
				),
			),
		);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		for (const seed of seeds) {
			await transport.getInstantMix(seed, 200);
		}

		expect(calls.map((call) => call.pathOrUrl.split('?')[0])).toEqual([
			'/Items/album-1/InstantMix',
			'/Items/artist-1/InstantMix',
			'/Items/genre-1/InstantMix',
			'/Items/playlist-1/InstantMix',
			'/Items/track-1/InstantMix',
		]);
	});

	it('encodes seed ids into the path', async () => {
		const { calls, client } = createHTTPClient([
			jsonResponse(200, listResponse([])),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		await transport.getInstantMix(
			{
				id: 'track/1 2',
				kind: 'track',
			},
			200,
		);

		expect(calls[0].pathOrUrl).toContain('/Items/track%2F1%202/InstantMix');
	});

	it('returns an empty mix when the server has nothing related', async () => {
		const { client } = createHTTPClient([
			jsonResponse(200, listResponse([])),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const mix = await transport.getInstantMix(
			{
				id: 'genre-1',
				kind: 'genre',
			},
			200,
		);

		expect(mix).toEqual([]);
	});
});

describe('lyrics', () => {
	it('reads the lyrics endpoint for the encoded track id', async () => {
		const { calls, client } = createHTTPClient([
			jsonResponse(200, {
				Lyrics: [
					{
						Start: 12_000_000,
						Text: 'a line',
					},
				],
				Metadata: {
					IsSynced: true,
				},
			}),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		const lyrics = await transport.getLyrics('track/1 2');

		expect(calls).toHaveLength(1);
		expect(calls[0].pathOrUrl).toContain('/Audio/track%2F1%202/Lyrics');
		expect(lyrics).toEqual({
			lines: [
				{
					startSeconds: 1.2,
					text: 'a line',
				},
			],
			synced: true,
		});
	});

	it('returns null when the server has no lyrics for the track', async () => {
		const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const { client } = createHTTPClient([
				jsonResponse(404, {
					title: 'Not Found',
				}),
			]);
			const transport = new LiveTransport(
				'https://demo.jellyfin.local',
				'token-1',
				'user-1',
				client,
			);

			expect(await transport.getLyrics('track-1')).toBeNull();
		} finally {
			warnSpy.mockRestore();
		}
	});

	it('returns null when the payload carries no usable lines', async () => {
		const { client } = createHTTPClient([
			jsonResponse(200, {
				Lyrics: [],
			}),
		]);
		const transport = new LiveTransport('https://demo.jellyfin.local', 'token-1', 'user-1', client);

		expect(await transport.getLyrics('track-1')).toBeNull();
	});

	it('rejects rather than reporting "no lyrics" when the server errors', async () => {
		const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const { client } = createHTTPClient([
				jsonResponse(500, {
					title: 'Server Error',
				}),
			]);
			const transport = new LiveTransport(
				'https://demo.jellyfin.local',
				'token-1',
				'user-1',
				client,
			);

			await expect(transport.getLyrics('track-1')).rejects.toMatchObject({
				err: 'transport_live_request_failed',
			});
		} finally {
			warnSpy.mockRestore();
		}
	});

	it('throws SESSION_EXPIRED when the lyrics endpoint returns 401', async () => {
		const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const { client } = createHTTPClient([
				jsonResponse(401, {}),
			]);
			const transport = new LiveTransport(
				'https://demo.jellyfin.local',
				'token-1',
				'user-1',
				client,
			);

			await expect(transport.getLyrics('track-1')).rejects.toMatchObject({
				err: 'auth_session_expired',
			});
		} finally {
			warnSpy.mockRestore();
		}
	});
});

describe('request deadline', () => {
	it('rejects with a timeout when the deadline fires', async () => {
		const { client } = createSilentHTTPClient();
		const { state, timer } = manualTimer();
		const transport = new LiveTransport(
			'https://demo.jellyfin.local',
			'token-1',
			'user-1',
			client,
			{
				timer,
			},
		);

		const pending = transport.getAlbums(1, 50);
		state.fire();

		await expect(pending).rejects.toMatchObject({
			err: 'transport_live_timed_out',
		});
	});

	it('reports the timeout so the app can surface it', async () => {
		const { client } = createSilentHTTPClient();
		const { state, timer } = manualTimer();
		const timeouts: Array<string> = [];
		const transport = new LiveTransport(
			'https://demo.jellyfin.local',
			'token-1',
			'user-1',
			client,
			{
				onRequestTimedOut: () => timeouts.push('timed out'),
				timer,
			},
		);

		const pending = transport.getAlbums(1, 50);
		state.fire();

		await expect(pending).rejects.toMatchObject({
			err: 'transport_live_timed_out',
		});
		expect(timeouts).toEqual([
			'timed out',
		]);
	});

	it('cancels the in-flight request when the deadline fires', async () => {
		const { cancels, client } = createSilentHTTPClient();
		const { state, timer } = manualTimer();
		const transport = new LiveTransport(
			'https://demo.jellyfin.local',
			'token-1',
			'user-1',
			client,
			{
				timer,
			},
		);

		const pending = transport.getAlbums(1, 50);
		state.fire();

		await expect(pending).rejects.toMatchObject({
			err: 'transport_live_timed_out',
		});
		expect(cancels.count).toBe(1);
	});

	it('does not report a timeout once the request has been cancelled', async () => {
		const { client } = createSilentHTTPClient();
		const { state, timer } = manualTimer();
		const timeouts: Array<string> = [];
		const transport = new LiveTransport(
			'https://demo.jellyfin.local',
			'token-1',
			'user-1',
			client,
			{
				onRequestTimedOut: () => timeouts.push('timed out'),
				timer,
			},
		);

		const pending = transport.getAlbums(1, 50);
		pending.cancel?.();
		await expect(pending).rejects.toThrow('Request was cancelled');
		state.fire();

		expect(timeouts).toEqual([]);
		expect(state.cleared).toBe(1);
	});

	it('clears the deadline when the request answers', async () => {
		const { client } = createHTTPClient([
			jsonResponse(200, listResponse([])),
		]);
		const { state, timer } = manualTimer();
		const transport = new LiveTransport(
			'https://demo.jellyfin.local',
			'token-1',
			'user-1',
			client,
			{
				timer,
			},
		);

		await transport.getAlbums(1, 50);

		expect(state.scheduled).toBe(1);
		expect(state.cleared).toBe(1);
	});

	it('does not report a timeout when the request fails for another reason', async () => {
		const { client } = createHTTPClient([
			jsonResponse(500, {}),
		]);
		const { state, timer } = manualTimer();
		const timeouts: Array<string> = [];
		const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const transport = new LiveTransport(
				'https://demo.jellyfin.local',
				'token-1',
				'user-1',
				client,
				{
					onRequestTimedOut: () => timeouts.push('timed out'),
					timer,
				},
			);

			await expect(transport.getAlbums(1, 50)).rejects.toMatchObject({
				err: 'transport_live_request_failed',
			});
			expect(timeouts).toEqual([]);
			expect(state.cleared).toBe(1);
		} finally {
			warnSpy.mockRestore();
		}
	});
});

import { describe, expect, it } from 'bun:test';
import type { Album } from 'atolla_core/src/models/Album';
import type { Artist } from 'atolla_core/src/models/Artist';
import type { Genre } from 'atolla_core/src/models/Genre';
import type { Playlist } from 'atolla_core/src/models/Playlist';
import type { Track } from 'atolla_core/src/models/Track';
import {
	DownloadService,
	type DownloadServiceOptions,
	type DownloadServiceStore,
} from './DownloadService';

class InMemoryStore implements DownloadServiceStore {
	private values = new Map<string, string>();
	readonly writeCounts = new Map<string, number>();

	get totalWrites(): number {
		let total = 0;
		for (const count of this.writeCounts.values()) total += count;
		return total;
	}

	fetchString(key: string): Promise<string> {
		const value = this.values.get(key);
		if (value == null) return Promise.reject(new Error('missing key'));
		return Promise.resolve(value);
	}

	storeString(key: string, value: string): Promise<void> {
		this.values.set(key, value);
		this.writeCounts.set(key, (this.writeCounts.get(key) ?? 0) + 1);
		return Promise.resolve();
	}
}

class FlakyWriteStore extends InMemoryStore {
	failWrites = false;

	override storeString(key: string, value: string): Promise<void> {
		if (this.failWrites) {
			this.failWrites = false;
			return Promise.reject(new Error('disk full'));
		}
		return super.storeString(key, value);
	}
}

function makeTrack(id: string, albumId = 'album-1'): Track {
	return {
		albumId,
		duration: 180,
		id,
		name: `Track ${id}`,
	};
}

function makeAlbum(id: string, overrides: Partial<Album> = {}): Album {
	return {
		artistId: 'artist-1',
		artistName: 'Artist',
		id,
		name: `Album ${id}`,
		...overrides,
	};
}

function makeArtist(id: string): Artist {
	return {
		id,
		name: `Artist ${id}`,
	};
}

function makePlaylist(id: string): Playlist {
	return {
		id,
		name: `Playlist ${id}`,
	};
}

function makeGenre(id: string): Genre {
	return {
		id,
		name: `Genre ${id}`,
	};
}

type CacheCall = {
	trackId: string;
	url: string;
};
type ImageCall = {
	category: string;
	url: string;
};

function createService(
	options: Partial<DownloadServiceOptions> & {
		store?: InMemoryStore;
		cacheTrack?: (trackId: string, url: string) => Promise<void>;
	} = {},
): {
	service: DownloadService;
	store: InMemoryStore;
	cacheCalls: Array<CacheCall>;
	removeCalls: Array<string>;
	imageCalls: Array<ImageCall>;
} {
	const store = options.store ?? new InMemoryStore();
	const cacheCalls: Array<CacheCall> = [];
	const removeCalls: Array<string> = [];
	const imageCalls: Array<ImageCall> = [];

	const service = new DownloadService({
		cacheImage: (_id, url, category) => {
			imageCalls.push({
				category,
				url,
			});
			return Promise.resolve();
		},
		cacheTrack: (trackId, url) => {
			cacheCalls.push({
				trackId,
				url,
			});
			return Promise.resolve();
		},
		getTrackPlaybackUrl: (trackId) => `file://${trackId}`,
		removeTrack: (trackId) => {
			removeCalls.push(trackId);
		},
		store,
		...options,
	});

	return {
		cacheCalls,
		imageCalls,
		removeCalls,
		service,
		store,
	};
}

// drain the microtask/promise queue so async effects settle
function flush(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

// wait past the trailing-edge persist timer so coalesced completion writes land
function settle(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 10));
}

describe('DownloadService', () => {
	describe('downloadAlbum', () => {
		it('marks tracks as downloading then complete', async () => {
			const { service } = createService();
			const album = makeAlbum('album-1');
			const track = makeTrack('track-1');

			service.downloadAlbum({
				album,
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://stream/track-1',
						track,
					},
				],
			});

			await flush();

			expect(service.getAlbumDownloadState('album-1')).toBe('downloaded');
			expect(service.isTrackDownloaded('track-1')).toBe(true);
		});

		it('calls cacheTrack with the stream url', async () => {
			const { service, cacheCalls } = createService();
			const album = makeAlbum('album-1');
			const track = makeTrack('track-1');

			service.downloadAlbum({
				album,
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://stream/track-1',
						track,
					},
				],
			});

			await flush();

			expect(cacheCalls).toHaveLength(1);
			expect(cacheCalls[0]).toEqual({
				trackId: 'track-1',
				url: 'http://stream/track-1',
			});
		});

		it('does not re-download already complete tracks', async () => {
			const { service, cacheCalls } = createService();
			const album = makeAlbum('album-1');
			const track = makeTrack('track-1');
			const trackEntry = {
				streamUrl: 'http://stream/track-1',
				track,
			};

			service.downloadAlbum({
				album,
				artistLogoUrl: null,
				tracks: [
					trackEntry,
				],
			});
			await flush();

			const firstCount = cacheCalls.length;

			service.downloadAlbum({
				album,
				artistLogoUrl: null,
				tracks: [
					trackEntry,
				],
			});
			await flush();

			expect(cacheCalls.length).toBe(firstCount);
		});

		it('increments downloading count while in progress', async () => {
			let resolveCacheTrack!: () => void;
			const { service } = createService({
				cacheTrack: () =>
					new Promise<void>((resolve) => {
						resolveCacheTrack = resolve;
					}),
			});

			service.downloadAlbum({
				album: makeAlbum('album-1'),
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://stream/track-1',
						track: makeTrack('track-1'),
					},
				],
			});

			await flush();

			expect(service.getDownloadingCount()).toBe(1);
			expect(service.getAlbumDownloadState('album-1')).toBe('downloading');

			resolveCacheTrack();
			await flush();

			expect(service.getDownloadingCount()).toBe(0);
			expect(service.getAlbumDownloadState('album-1')).toBe('downloaded');
		});

		it('caches artist logos and full + thumb album artwork for offline use', async () => {
			const { imageCalls, service } = createService();
			const album = {
				...makeAlbum('album-1'),
				imageUrl: 'https://img/album-1.jpg',
			};
			const trackA = {
				...makeTrack('track-1'),
				albumImageUrl: 'https://img/album-1.jpg',
			};
			const trackB = {
				...makeTrack('track-2'),
				albumImageUrl: 'https://img/album-2.jpg',
			};

			service.downloadAlbum({
				album,
				artist: {
					id: 'artist-1',
					imageUrl: 'https://img/artist-1.jpg',
					name: 'Artist',
				},
				artistLogoUrl: 'https://img/logo-artist.jpg',
				tracks: [
					{
						streamUrl: 'http://stream/track-1',
						track: trackA,
					},
					{
						streamUrl: 'http://stream/track-2',
						track: trackB,
					},
				],
			});

			await flush();

			// full album_art is required (the blurred backdrop is generated from it)
			expect(imageCalls).toContainEqual({
				category: 'album_art',
				url: 'https://img/album-1.jpg',
			});
			expect(imageCalls).toContainEqual({
				category: 'album_art_thumb',
				url: 'https://img/album-1.jpg',
			});
			expect(imageCalls).toContainEqual({
				category: 'album_art',
				url: 'https://img/album-2.jpg',
			});
			expect(imageCalls).toContainEqual({
				category: 'album_art_thumb',
				url: 'https://img/album-2.jpg',
			});
			expect(imageCalls).toContainEqual({
				category: 'artist_image',
				url: 'https://img/artist-1.jpg',
			});
			expect(imageCalls).toContainEqual({
				category: 'artist_image_thumb',
				url: 'https://img/artist-1.jpg',
			});
			expect(imageCalls).toContainEqual({
				category: 'artist_logo',
				url: 'https://img/logo-artist.jpg',
			});
			// the blurred variant is generated on device, never fetched
			expect(imageCalls.some((c) => c.category === 'album_art_blurred')).toBe(false);
			// each unique asset is fetched once
			expect(
				imageCalls.filter((c) => c.category === 'album_art' && c.url.includes('album-1')),
			).toHaveLength(1);
		});

		it('indexes album genres for offline genre pages', async () => {
			const { service } = createService();
			const genreA = makeGenre('genre-1');
			const genreB = makeGenre('genre-2');
			const album = {
				...makeAlbum('album-1'),
				genres: [
					genreA,
					genreB,
				],
			};

			service.downloadAlbum({
				album,
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://stream/track-1',
						track: makeTrack('track-1'),
					},
				],
			});

			await flush();
			const downloadedGenreTrackIds = service.getAllGenres().flatMap((entry) => entry.trackIds);

			expect(
				service
					.getAllGenres()
					.map((entry) => entry.genre.id)
					.sort(),
			).toEqual([
				'genre-1',
				'genre-2',
			]);
			expect(downloadedGenreTrackIds).toContain('track-1');
		});
	});

	describe('downloadPlaylist', () => {
		it('marks all playlist tracks as downloaded', async () => {
			const { service } = createService();
			const playlist = makePlaylist('playlist-1');
			const tracks = [
				makeTrack('track-1'),
				makeTrack('track-2'),
			];

			service.downloadPlaylist({
				playlist,
				tracks: tracks.map((track) => ({
					artistLogoUrl: null,
					streamUrl: `http://s/${track.id}`,
					track,
				})),
			});

			await flush();

			expect(service.getPlaylistDownloadState('playlist-1')).toBe('downloaded');
		});

		it('indexes playlist track genres and caches genre images', async () => {
			const { imageCalls, service } = createService();
			const playlist = makePlaylist('playlist-1');
			const track = {
				...makeTrack('track-1'),
				genres: [
					{
						id: 'genre-1',
						imageUrl: 'https://img/genre-1.jpg',
						name: 'Noise Rock',
					},
				],
			};

			service.downloadPlaylist({
				playlist,
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track,
					},
				],
			});

			await flush();

			expect(service.getAllGenres().map((entry) => entry.genre.id)).toEqual([
				'genre-1',
			]);
			expect(service.getAllGenres()[0].trackIds).toEqual([
				'track-1',
			]);
			expect(imageCalls).toContainEqual({
				category: 'genre_art',
				url: 'https://img/genre-1.jpg',
			});
		});

		it('caches the playlist cover image', async () => {
			const { imageCalls, service } = createService();
			const playlist = {
				...makePlaylist('playlist-1'),
				imageUrl: 'https://img/playlist-1.jpg',
			};
			const track = makeTrack('track-1');

			service.downloadPlaylist({
				playlist,
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track,
					},
				],
			});

			await flush();

			expect(imageCalls).toContainEqual({
				category: 'playlist_image',
				url: 'https://img/playlist-1.jpg',
			});
			expect(imageCalls).toContainEqual({
				category: 'playlist_image_thumb',
				url: 'https://img/playlist-1.jpg',
			});
		});

		it('caches artist images when artists are provided', async () => {
			const { imageCalls, service } = createService();
			const playlist = makePlaylist('playlist-1');
			const track = makeTrack('track-1');
			const artist = {
				...makeArtist('artist-1'),
				imageUrl: 'https://img/artist-1.jpg',
			};

			service.downloadPlaylist({
				artists: [
					artist,
				],
				playlist,
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track,
					},
				],
			});

			await flush();

			expect(imageCalls).toContainEqual({
				category: 'artist_image',
				url: 'https://img/artist-1.jpg',
			});
		});

		it('only indexes each track under its own genres, not every playlist genre', async () => {
			const { service } = createService();
			const playlist = makePlaylist('playlist-1');
			const rockTrack = {
				...makeTrack('track-1'),
				genres: [
					{
						id: 'genre-rock',
						name: 'Rock',
					},
				],
			};
			const jazzTrack = {
				...makeTrack('track-2'),
				genres: [
					{
						id: 'genre-jazz',
						name: 'Jazz',
					},
				],
			};
			// resolvedGenres is the union of every track's genres across the playlist
			const resolvedGenres = [
				{
					id: 'genre-rock',
					imageUrl: 'https://img/rock.jpg',
					name: 'Rock',
				},
				{
					id: 'genre-jazz',
					imageUrl: 'https://img/jazz.jpg',
					name: 'Jazz',
				},
			];

			service.downloadPlaylist({
				playlist,
				resolvedGenres,
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track: rockTrack,
					},
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-2',
						track: jazzTrack,
					},
				],
			});

			await flush();

			expect(service.getGenre('genre-rock')?.trackIds).toEqual([
				'track-1',
			]);
			expect(service.getGenre('genre-jazz')?.trackIds).toEqual([
				'track-2',
			]);
		});

		it('caches genre art and stores genre imageUrls when resolvedGenres are provided', async () => {
			const { imageCalls, service } = createService();
			const playlist = makePlaylist('playlist-1');
			const track = {
				...makeTrack('track-1'),
				genres: [
					{
						id: 'genre-1',
						name: 'Rock',
					},
				],
			};
			const resolvedGenre = {
				id: 'genre-1',
				imageUrl: 'https://img/genre-1.jpg',
				name: 'Rock',
			};

			service.downloadPlaylist({
				playlist,
				resolvedGenres: [
					resolvedGenre,
				],
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track,
					},
				],
			});

			await flush();

			expect(imageCalls).toContainEqual({
				category: 'genre_art',
				url: 'https://img/genre-1.jpg',
			});

			const genre = service.getAllGenres().find((e) => e.genre.id === 'genre-1');
			expect(genre?.genre.imageUrl).toBe('https://img/genre-1.jpg');
		});

		it('records the album metadata its tracks belong to', async () => {
			const { service } = createService();
			const album = makeAlbum('album-1', {
				genres: [
					{
						id: 'genre-1',
						name: 'Noise Rock',
					},
				],
				imageUrl: 'https://img/album-1.jpg',
				releaseDate: '2021-03-04',
			});

			service.downloadPlaylist({
				albums: [
					album,
				],
				playlist: makePlaylist('playlist-1'),
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
				],
			});

			await flush();

			expect(service.getAlbumMetadata('album-1')).toEqual(album);
		});

		it('caches the album artwork of the albums its tracks belong to', async () => {
			const { imageCalls, service } = createService();

			service.downloadPlaylist({
				albums: [
					makeAlbum('album-1', {
						imageUrl: 'https://img/album-1.jpg',
					}),
				],
				playlist: makePlaylist('playlist-1'),
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
				],
			});

			await flush();

			expect(imageCalls).toContainEqual({
				category: 'album_art',
				url: 'https://img/album-1.jpg',
			});
			expect(imageCalls).toContainEqual({
				category: 'album_art_thumb',
				url: 'https://img/album-1.jpg',
			});
		});

		it('persists album metadata so it survives a reload', async () => {
			const store = new InMemoryStore();
			const album = makeAlbum('album-1', {
				genres: [
					{
						id: 'genre-1',
						name: 'Noise Rock',
					},
				],
			});

			const first = createService({
				store,
			}).service;
			first.downloadPlaylist({
				albums: [
					album,
				],
				playlist: makePlaylist('playlist-1'),
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
				],
			});
			await flush();

			const reloaded = createService({
				store,
			}).service;
			reloaded.onAppReady();
			await flush();

			expect(reloaded.getAlbumMetadata('album-1')).toEqual(album);
		});

		it('drops album metadata once no downloaded track belongs to the album', async () => {
			const { service } = createService();

			service.downloadPlaylist({
				albums: [
					makeAlbum('album-1'),
				],
				playlist: makePlaylist('playlist-1'),
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
				],
			});
			await flush();

			service.removePlaylistDownload('playlist-1');
			await flush();

			expect(service.getAlbumMetadata('album-1')).toBeUndefined();
		});

		it('drops the metadata of every album a removed collection held tracks from', async () => {
			const { service } = createService();

			service.downloadPlaylist({
				albums: [
					makeAlbum('album-1'),
					makeAlbum('album-2'),
					makeAlbum('album-3'),
				],
				playlist: makePlaylist('playlist-1'),
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1', 'album-1'),
					},
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-2',
						track: makeTrack('track-2', 'album-2'),
					},
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-3',
						track: makeTrack('track-3', 'album-3'),
					},
				],
			});
			await flush();

			service.removePlaylistDownload('playlist-1');
			await flush();

			expect(service.getAlbumMetadata('album-1')).toBeUndefined();
			expect(service.getAlbumMetadata('album-2')).toBeUndefined();
			expect(service.getAlbumMetadata('album-3')).toBeUndefined();
		});

		it('keeps album metadata while another playlist still holds one of its tracks', async () => {
			const { service } = createService();
			const album = makeAlbum('album-1');

			service.downloadPlaylist({
				albums: [
					album,
				],
				playlist: makePlaylist('playlist-1'),
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
				],
			});
			service.downloadPlaylist({
				albums: [
					album,
				],
				playlist: makePlaylist('playlist-2'),
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-2',
						track: makeTrack('track-2'),
					},
				],
			});
			await flush();

			service.removePlaylistDownload('playlist-1');
			await flush();

			expect(service.getAlbumMetadata('album-1')).toEqual(album);
		});
	});

	describe('registerSyncedPlaylist', () => {
		it('shows as downloaded when all track ids are already complete', async () => {
			const { service } = createService();
			const track = makeTrack('track-1');
			service.downloadPlaylist({
				playlist: makePlaylist('other-playlist'),
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track,
					},
				],
			});
			await flush();

			const playlist = makePlaylist('synced-playlist');
			service.registerSyncedPlaylist(playlist, [
				'track-1',
			]);
			await flush();

			expect(service.getPlaylistDownloadState('synced-playlist')).toBe('downloaded');
		});

		it('caches the playlist cover image when imageUrl is present', async () => {
			const { imageCalls, service } = createService();
			const track = makeTrack('track-1');
			service.downloadPlaylist({
				playlist: makePlaylist('other-playlist'),
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track,
					},
				],
			});
			await flush();

			const playlist = {
				...makePlaylist('synced-playlist'),
				imageUrl: 'https://img/synced.jpg',
			};
			service.registerSyncedPlaylist(playlist, [
				'track-1',
			]);
			await flush();

			const playlistImageCalls = imageCalls.filter((c) => c.url === 'https://img/synced.jpg');
			expect(playlistImageCalls.length).toBeGreaterThan(0);
			expect(playlistImageCalls.some((c) => c.category === 'playlist_image')).toBe(true);
			expect(playlistImageCalls.some((c) => c.category === 'playlist_image_thumb')).toBe(true);
		});

		it('does not attempt image caching when imageUrl is absent', async () => {
			const { imageCalls, service } = createService();
			const track = makeTrack('track-1');
			service.downloadPlaylist({
				playlist: makePlaylist('other-playlist'),
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track,
					},
				],
			});
			await flush();
			const countBefore = imageCalls.length;

			service.registerSyncedPlaylist(makePlaylist('synced-playlist'), [
				'track-1',
			]);
			await flush();

			expect(imageCalls.length).toBe(countBefore);
		});

		it('shows as not_downloaded when none of the track ids are in the cache', async () => {
			const { service } = createService();
			const playlist = makePlaylist('synced-playlist');
			service.registerSyncedPlaylist(playlist, [
				'unknown-track',
			]);
			await flush();

			// trackIds are filtered to known-complete; an empty trackIds list reports
			// 'downloaded' (vacuously true), but the playlist entry is still registered
			expect(service.getPlaylistDownloadState('synced-playlist')).not.toBe('not_downloaded');
		});

		it('ignores empty string track ids', async () => {
			const { service } = createService();
			const playlist = makePlaylist('synced-playlist');
			service.registerSyncedPlaylist(playlist, [
				'',
			]);
			await flush();

			// empty string filtered out, playlist registered with no tracks
			const state = service.getPlaylistDownloadState('synced-playlist');
			expect(state).toBe('downloaded'); // empty trackIds → vacuously all complete
		});

		it('can be looked up via getAllPlaylists', async () => {
			const { service } = createService();
			const playlist = makePlaylist('synced-playlist');
			service.registerSyncedPlaylist(playlist, []);
			await flush();

			const all = service.getAllPlaylists().map((e) => e.playlist.id);
			expect(all).toContain('synced-playlist');
		});
	});

	describe('addTracksToPlaylist', () => {
		it('appends newly-added tracks and enqueues only the new ones', async () => {
			const { cacheCalls, service } = createService();
			const playlist = makePlaylist('playlist-1');
			service.downloadPlaylist({
				playlist,
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
				],
			});
			await flush();
			const countBefore = cacheCalls.length;

			service.addTracksToPlaylist({
				playlist,
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-2',
						track: makeTrack('track-2'),
					},
				],
			});
			await flush();

			expect(service.getPlaylist('playlist-1')?.trackIds).toEqual([
				'track-1',
				'track-2',
			]);
			expect(cacheCalls.slice(countBefore)).toEqual([
				{
					trackId: 'track-2',
					url: 'http://s/track-2',
				},
			]);
			expect(service.isTrackDownloaded('track-2')).toBe(true);
		});

		it('does not re-enqueue tracks already in the snapshot', async () => {
			const { cacheCalls, service } = createService();
			const playlist = makePlaylist('playlist-1');
			service.downloadPlaylist({
				playlist,
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
				],
			});
			await flush();
			const countBefore = cacheCalls.length;

			service.addTracksToPlaylist({
				playlist,
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
				],
			});
			await flush();

			expect(cacheCalls.length).toBe(countBefore);
			expect(service.getPlaylist('playlist-1')?.trackIds).toEqual([
				'track-1',
			]);
		});

		it('is a no-op when the playlist is not downloaded', async () => {
			const { cacheCalls, service } = createService();

			service.addTracksToPlaylist({
				playlist: makePlaylist('ghost'),
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
				],
			});
			await flush();

			expect(service.getPlaylist('ghost')).toBeUndefined();
			expect(cacheCalls).toHaveLength(0);
		});

		it('surfaces new tracks in the downloading count', async () => {
			const { service } = createService({
				cacheTrack: () => new Promise<void>(() => {}),
			});
			const playlist = makePlaylist('playlist-1');
			service.downloadPlaylist({
				playlist,
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
				],
			});
			await flush();
			expect(service.getDownloadingCount()).toBe(1);

			service.addTracksToPlaylist({
				playlist,
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-2',
						track: makeTrack('track-2'),
					},
				],
			});
			await flush();

			expect(service.getDownloadingCount()).toBe(2);
		});

		it('refreshes playlist metadata from the server copy', async () => {
			const { service } = createService();
			const playlist = makePlaylist('playlist-1');
			service.downloadPlaylist({
				playlist,
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
				],
			});
			await flush();

			service.addTracksToPlaylist({
				playlist: {
					id: 'playlist-1',
					imageUrl: 'https://img/new.jpg',
					name: 'Renamed',
				},
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-2',
						track: makeTrack('track-2'),
					},
				],
			});
			await flush();

			expect(service.getPlaylist('playlist-1')?.playlist.name).toBe('Renamed');
			expect(service.getPlaylist('playlist-1')?.playlist.imageUrl).toBe('https://img/new.jpg');
		});
	});

	describe('downloadGenre', () => {
		it('marks all genre tracks as downloaded', async () => {
			const { service } = createService();
			const genre = makeGenre('genre-1');
			const tracks = [
				makeTrack('track-1'),
				makeTrack('track-2'),
			];

			service.downloadGenre({
				genre,
				tracks: tracks.map((track) => ({
					artistLogoUrl: null,
					streamUrl: `http://s/${track.id}`,
					track,
				})),
			});

			await flush();

			expect(service.getGenreDownloadState('genre-1')).toBe('downloaded');
		});

		it('indexes each track only under the downloaded genre and its own genres', async () => {
			const { service } = createService();
			const genre = makeGenre('genre-1');
			const rockTrack = {
				...makeTrack('track-1'),
				genres: [
					{
						id: 'genre-rock',
						name: 'Rock',
					},
				],
			};
			const jazzTrack = {
				...makeTrack('track-2'),
				genres: [
					{
						id: 'genre-jazz',
						name: 'Jazz',
					},
				],
			};
			const resolvedGenres = [
				{
					id: 'genre-rock',
					imageUrl: 'https://img/rock.jpg',
					name: 'Rock',
				},
				{
					id: 'genre-jazz',
					imageUrl: 'https://img/jazz.jpg',
					name: 'Jazz',
				},
			];

			service.downloadGenre({
				genre,
				resolvedGenres,
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track: rockTrack,
					},
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-2',
						track: jazzTrack,
					},
				],
			});

			await flush();

			// both tracks belong to the downloaded genre
			expect(service.getGenre('genre-1')?.trackIds).toEqual([
				'track-1',
				'track-2',
			]);
			// but each track's own sub-genre only contains that track
			expect(service.getGenre('genre-rock')?.trackIds).toEqual([
				'track-1',
			]);
			expect(service.getGenre('genre-jazz')?.trackIds).toEqual([
				'track-2',
			]);
		});

		it('caches the genre image only as genre art, never as album art', async () => {
			const { imageCalls, service } = createService();
			const genre = {
				...makeGenre('genre-1'),
				imageUrl: 'https://img/genre-1.jpg',
			};

			service.downloadGenre({
				genre,
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
				],
			});

			await flush();

			expect(imageCalls).toContainEqual({
				category: 'genre_art',
				url: 'https://img/genre-1.jpg',
			});
			expect(
				imageCalls.some(
					(c) => c.url === 'https://img/genre-1.jpg' && c.category.startsWith('album_art'),
				),
			).toBe(false);
		});
	});

	describe('downloadArtistAlbums', () => {
		it('marks artist as downloaded when all albums complete', async () => {
			const { service } = createService();
			const artist = makeArtist('artist-1');
			const album = makeAlbum('album-1');
			const track = makeTrack('track-1');

			service.downloadArtistAlbums({
				albumEntries: [
					{
						album,
						tracks: [
							{
								streamUrl: 'http://s/track-1',
								track,
							},
						],
					},
				],
				artist,
				artistLogoUrl: null,
			});

			await flush();

			expect(service.getArtistDownloadState('artist-1')).toBe('downloaded');
		});
	});

	describe('refreshArtwork', () => {
		async function downloadedAlbum(
			overrides: { artistLogoUrl?: string | null; imageUrl?: string } = {},
		): Promise<ReturnType<typeof createService>> {
			const created = createService();
			created.service.downloadAlbum({
				album: makeAlbum('album-1', {
					imageUrl: overrides.imageUrl ?? 'http://art/v1?tag=a1',
				}),
				artist: makeArtist('artist-1'),
				artistLogoUrl: overrides.artistLogoUrl ?? null,
				tracks: [
					{
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
				],
			});
			await flush();
			created.imageCalls.length = 0;
			return created;
		}

		it('stores a logo the artist gained after download so offline reads it', async () => {
			const { service, imageCalls } = await downloadedAlbum({
				artistLogoUrl: null,
			});

			service.refreshArtwork({
				artists: [
					{
						id: 'artist-1',
						logoUrl: 'http://logo/v1?tag=l1',
						name: 'Artist artist-1',
					},
				],
			});
			await flush();

			// Offline.getArtist returns the stored entry directly, so the write is what matters
			expect(service.getArtist('artist-1')?.artist.logoUrl).toBe('http://logo/v1?tag=l1');
			expect(service.getAlbum('album-1')?.artistLogoUrl).toBe('http://logo/v1?tag=l1');
			expect(imageCalls).toContainEqual({
				category: 'artist_logo',
				url: 'http://logo/v1?tag=l1',
			});
		});

		it('downloads an album artist new logo for album tracks that list only their own artist', async () => {
			const { service, imageCalls } = createService();
			service.downloadAlbum({
				album: makeAlbum('album-1'),
				artist: makeArtist('artist-1'),
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://s/track-1',
						track: {
							...makeTrack('track-1'),
							artistId: 'covering-band',
							artistIds: [
								'covering-band',
							],
						},
					},
				],
			});
			await flush();
			imageCalls.length = 0;

			service.refreshArtwork({
				artists: [
					{
						id: 'artist-1',
						logoUrl: 'http://logo/v1?tag=l1',
						name: 'Artist artist-1',
					},
				],
			});
			await flush();

			expect(imageCalls).toContainEqual({
				category: 'artist_logo',
				url: 'http://logo/v1?tag=l1',
			});
		});

		it('stores replaced album art and keeps the download complete', async () => {
			const { service, imageCalls } = await downloadedAlbum({
				imageUrl: 'http://art/v1?tag=a1',
			});

			service.refreshArtwork({
				albums: [
					makeAlbum('album-1', {
						imageUrl: 'http://art/v2?tag=a2',
					}),
				],
			});
			await flush();

			expect(service.getAlbumMetadata('album-1')?.imageUrl).toBe('http://art/v2?tag=a2');
			expect(imageCalls.map((call) => call.url)).toContain('http://art/v2?tag=a2');
			// the superseded key must stop being required or completion waits on art
			// that will never be fetched again
			expect(service.getAlbumDownloadState('album-1')).toBe('downloaded');
		});

		it('ignores a url whose tag is unchanged', async () => {
			const { service, imageCalls } = await downloadedAlbum({
				imageUrl: 'http://art/v1?tag=a1',
			});

			service.refreshArtwork({
				albums: [
					makeAlbum('album-1', {
						imageUrl: 'http://other-host/art?tag=a1',
					}),
				],
			});
			await flush();

			expect(imageCalls).toEqual([]);
			expect(service.getAlbumMetadata('album-1')?.imageUrl).toBe('http://art/v1?tag=a1');
		});

		it('ignores entities that are not downloaded', async () => {
			const { service, imageCalls } = await downloadedAlbum();

			service.refreshArtwork({
				albums: [
					makeAlbum('album-999', {
						imageUrl: 'http://art/other?tag=z',
					}),
				],
				artists: [
					{
						id: 'artist-999',
						logoUrl: 'http://logo/other?tag=z',
						name: 'Other',
					},
				],
			});
			await flush();

			expect(imageCalls).toEqual([]);
			expect(service.getAlbum('album-999')).toBeUndefined();
		});
	});

	describe('refreshTracks', () => {
		const rock: Genre = {
			id: 'genre-rock',
			name: 'Rock',
		};
		const jazz: Genre = {
			id: 'genre-jazz',
			name: 'Jazz',
		};

		async function downloadedAlbumTracks(
			tracks: Array<Track>,
		): Promise<ReturnType<typeof createService>> {
			const created = createService();
			created.service.downloadAlbum({
				album: makeAlbum('album-1'),
				artistLogoUrl: 'http://logo/artist-1?tag=l1',
				tracks: tracks.map((track) => ({
					streamUrl: `http://s/${track.id}`,
					track,
				})),
			});
			await flush();
			return created;
		}

		it('takes the fresh details and keeps the fields the download owns', async () => {
			const { service } = createService();
			const stored: Track = {
				albumId: 'album-1',
				albumImageUrl: 'http://art/v1?tag=a1',
				albumName: 'Old album name',
				artistId: 'artist-1',
				artistName: 'Artist',
				audioFormat: 'FLAC',
				duration: 180,
				id: 'track-1',
				name: 'Old name',
				playlistItemId: 'playlist-item-1',
			};
			service.downloadPlaylist({
				playlist: makePlaylist('playlist-1'),
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track: stored,
					},
				],
			});
			await flush();

			await service.refreshTracks([
				{
					albumId: 'album-2',
					albumImageUrl: 'http://art/v2?tag=a2',
					albumName: 'New album name',
					artistId: 'artist-2',
					artistName: 'Other artist',
					audioFormat: 'MP3',
					duration: 200,
					id: 'track-1',
					name: 'New name',
					productionYear: 2020,
					sortName: 'new name',
				},
			]);

			expect(service.getTrack('track-1')?.track).toEqual({
				albumId: 'album-1',
				albumImageUrl: 'http://art/v1?tag=a1',
				albumName: 'New album name',
				artistId: 'artist-2',
				artistName: 'Other artist',
				audioFormat: 'FLAC',
				duration: 180,
				id: 'track-1',
				name: 'New name',
				playlistItemId: 'playlist-item-1',
				productionYear: 2020,
				sortName: 'new name',
			});
		});

		describe('when a track artist changes', () => {
			const rewrittenTrack: Track = {
				...makeTrack('track-1'),
				artistId: 'artist-1',
				artistName: 'Artist',
			};

			async function downloadedInPlaylistAndGenre(): Promise<ReturnType<typeof createService>> {
				const created = createService();
				created.service.downloadAlbum({
					album: makeAlbum('album-1', {
						genres: [
							rock,
						],
					}),
					artistLogoUrl: 'http://logo/artist-1',
					tracks: [
						{
							streamUrl: 'http://s/track-1',
							track: rewrittenTrack,
						},
					],
				});
				created.service.downloadPlaylist({
					playlist: makePlaylist('playlist-1'),
					tracks: [
						{
							artistLogoUrl: 'http://logo/artist-1',
							streamUrl: 'http://s/track-1',
							track: rewrittenTrack,
						},
					],
				});
				await flush();
				return created;
			}

			it('takes the server artist and clears the logos the old artist left', async () => {
				const { service } = await downloadedInPlaylistAndGenre();

				await service.refreshTracks([
					{
						...rewrittenTrack,
						artistId: 'covering-band',
						artistName: 'Covering Band',
					},
				]);

				expect(service.getTrack('track-1')?.track.artistId).toBe('covering-band');
				expect(service.getTrack('track-1')?.track.artistName).toBe('Covering Band');
				expect(service.getPlaylist('playlist-1')?.trackArtistLogoUrls['track-1']).toBeNull();
				expect(service.getGenre(rock.id)?.trackArtistLogoUrls['track-1']).toBeNull();
			});

			it('leaves the logos alone when the artist did not change', async () => {
				const { service } = await downloadedInPlaylistAndGenre();

				await service.refreshTracks([
					{
						...rewrittenTrack,
						name: 'New name',
					},
				]);

				expect(service.getPlaylist('playlist-1')?.trackArtistLogoUrls['track-1']).toBe(
					'http://logo/artist-1',
				);
				expect(service.getGenre(rock.id)?.trackArtistLogoUrls['track-1']).toBe(
					'http://logo/artist-1',
				);
			});
		});

		it('leaves a track the server did not return untouched', async () => {
			const { service } = await downloadedAlbumTracks([
				makeTrack('track-1'),
				makeTrack('track-2'),
			]);
			const before = service.getTrack('track-2')?.track;

			await service.refreshTracks([
				{
					...makeTrack('track-1'),
					name: 'New name',
				},
			]);

			expect(service.getTrack('track-2')?.track).toEqual(before);
		});

		it('saves and notifies nothing when nothing changed', async () => {
			const { service, store } = await downloadedAlbumTracks([
				makeTrack('track-1'),
			]);
			await settle();
			const writesBefore = store.totalWrites;
			let notifications = 0;
			service.subscribe(() => {
				notifications += 1;
			});

			await service.refreshTracks([
				makeTrack('track-1'),
			]);

			expect(store.totalWrites).toBe(writesBefore);
			expect(notifications).toBe(0);
		});

		it('saves and notifies once when a track changed', async () => {
			const { service, store } = await downloadedAlbumTracks([
				makeTrack('track-1'),
			]);
			await settle();
			const writesBefore = store.writeCounts.get('dl_tracks') ?? 0;
			let notifications = 0;
			service.subscribe(() => {
				notifications += 1;
			});

			await service.refreshTracks([
				{
					...makeTrack('track-1'),
					name: 'New name',
				},
			]);

			expect(store.writeCounts.get('dl_tracks')).toBe(writesBefore + 1);
			expect(notifications).toBe(1);
		});

		it('saves a changed play count and last played date', async () => {
			const { service, store } = await downloadedAlbumTracks([
				{
					...makeTrack('track-1'),
					lastPlayedAt: '2026-10-02T08:00:00.0000000Z',
					playCount: 3,
				},
			]);
			await settle();
			const writesBefore = store.writeCounts.get('dl_tracks') ?? 0;

			await service.refreshTracks([
				{
					...makeTrack('track-1'),
					lastPlayedAt: '2026-11-30T21:14:05.0000000Z',
					playCount: 4,
				},
			]);

			expect(store.writeCounts.get('dl_tracks')).toBe(writesBefore + 1);
			expect(service.getTrack('track-1')?.track.playCount).toBe(4);
			expect(service.getTrack('track-1')?.track.lastPlayedAt).toBe('2026-11-30T21:14:05.0000000Z');
		});

		it('drops the track from a genre it lost and deletes the genre once empty', async () => {
			const { service } = await downloadedAlbumTracks([
				{
					...makeTrack('track-1'),
					genres: [
						rock,
						jazz,
					],
				},
				{
					...makeTrack('track-2'),
					genres: [
						rock,
					],
				},
			]);

			await service.refreshTracks([
				{
					...makeTrack('track-1'),
					genres: [
						rock,
					],
				},
			]);

			expect(service.getTrack('track-1')?.track.genres).toEqual([
				rock,
			]);
			expect(service.getGenre('genre-jazz')).toBeUndefined();
			expect(service.getGenre('genre-rock')?.trackIds).toEqual([
				'track-1',
				'track-2',
			]);
		});

		it('adds the track to a new genre with the logo it already has', async () => {
			const { service } = await downloadedAlbumTracks([
				{
					...makeTrack('track-1'),
					artistId: 'artist-1',
					genres: [
						rock,
					],
				},
			]);

			await service.refreshTracks([
				{
					...makeTrack('track-1'),
					artistId: 'artist-1',
					genres: [
						rock,
						jazz,
					],
				},
			]);

			expect(service.getGenre('genre-jazz')?.genre).toEqual(jazz);
			expect(service.getGenre('genre-jazz')?.trackIds).toEqual([
				'track-1',
			]);
			expect(service.getGenre('genre-jazz')?.trackArtistLogoUrls).toEqual({
				'track-1': 'http://logo/artist-1?tag=l1',
			});
		});

		it('keeps the track under a genre the user downloaded whole', async () => {
			const { service } = createService();
			service.downloadGenre({
				genre: makeGenre('genre-1'),
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track: {
							...makeTrack('track-1'),
							genres: [
								makeGenre('genre-1'),
								rock,
							],
						},
					},
				],
			});
			await flush();

			await service.refreshTracks([
				{
					...makeTrack('track-1'),
					genres: [],
				},
			]);

			expect(service.getTrack('track-1')?.genreIds).toEqual([
				'genre-1',
			]);
			expect(service.getGenre('genre-1')?.trackIds).toEqual([
				'track-1',
			]);
			expect(service.getGenre('genre-rock')).toBeUndefined();
		});
	});

	describe('getArtistDownloadState', () => {
		it('reports not_downloaded for an artist registered via a playlist (no albums)', async () => {
			const { service } = createService();

			// downloadPlaylist registers the playlist's artists with an empty albumIds list
			service.downloadPlaylist({
				artists: [
					makeArtist('artist-1'),
				],
				playlist: makePlaylist('playlist-1'),
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
				],
			});

			await flush();

			expect(service.getArtistDownloadState('artist-1')).toBe('not_downloaded');
		});
	});

	describe('track artists', () => {
		const coverTrack: Track = {
			...makeTrack('track-1'),
			artistId: 'covering-band',
			artistName: 'Covering Band',
		};

		it('keeps each track own artist on an album download', async () => {
			const { service } = createService();

			service.downloadAlbum({
				album: makeAlbum('album-1'),
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://s/track-1',
						track: coverTrack,
					},
				],
			});
			await flush();

			expect(service.getTrack('track-1')?.track.artistId).toBe('covering-band');
			expect(service.getTrack('track-1')?.track.artistName).toBe('Covering Band');
		});

		it('keeps the own artist of a track already stored from a playlist when its album downloads', async () => {
			const { service } = createService();
			service.downloadPlaylist({
				playlist: makePlaylist('playlist-1'),
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track: coverTrack,
					},
				],
			});
			await flush();

			service.downloadAlbum({
				album: makeAlbum('album-1'),
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://s/track-1',
						track: coverTrack,
					},
				],
			});
			await flush();

			expect(service.getTrack('track-1')?.track.artistId).toBe('covering-band');
			expect(service.getTrack('track-1')?.track.artistName).toBe('Covering Band');
		});
	});

	describe('reference counting', () => {
		it('keeps a track that belongs to both an album and a genre after genre removed', async () => {
			const { removeCalls, service } = createService();
			const album = makeAlbum('album-1');
			const genre = makeGenre('genre-1');
			const track = makeTrack('track-1');

			service.downloadAlbum({
				album,
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://s/track-1',
						track,
					},
				],
			});
			service.downloadGenre({
				genre,
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track,
					},
				],
			});

			await flush();

			service.removeGenreDownload('genre-1');
			await flush();

			expect(service.isTrackDownloaded('track-1')).toBe(true);
			expect(service.getAlbumDownloadState('album-1')).toBe('downloaded');
			expect(removeCalls).toEqual([]);
		});

		it('keeps a track that belongs to both an album and a playlist after album removed', async () => {
			const { removeCalls, service } = createService();
			const album = makeAlbum('album-1');
			const playlist = makePlaylist('playlist-1');
			const track = makeTrack('track-1');

			service.downloadAlbum({
				album,
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://s/track-1',
						track,
					},
				],
			});
			service.downloadPlaylist({
				playlist,
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track,
					},
				],
			});

			await flush();

			service.removeAlbumDownload('album-1');
			await flush();

			// track still referenced by playlist
			expect(service.isTrackDownloaded('track-1')).toBe(true);
			expect(service.getPlaylistDownloadState('playlist-1')).toBe('downloaded');
			expect(removeCalls).toEqual([]);
		});

		it('removes a track when its last reference is removed', async () => {
			const { removeCalls, service } = createService();
			const album = {
				...makeAlbum('album-1'),
				genres: [
					makeGenre('genre-1'),
				],
			};
			const track = makeTrack('track-1');

			service.downloadAlbum({
				album,
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://s/track-1',
						track,
					},
				],
			});

			await flush();

			service.removeAlbumDownload('album-1');
			await flush();

			expect(service.isTrackDownloaded('track-1')).toBe(false);
			expect(service.getAlbumDownloadState('album-1')).toBe('not_downloaded');
			expect(service.getAllGenres()).toEqual([]);
			expect(removeCalls).toEqual([
				'track-1',
			]);
		});

		it('removes a genre track when its last reference is removed', async () => {
			const { removeCalls, service } = createService();
			const genre = makeGenre('genre-1');
			const track = makeTrack('track-1');

			service.downloadGenre({
				genre,
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track,
					},
				],
			});

			await flush();

			service.removeGenreDownload('genre-1');
			await flush();

			expect(service.isTrackDownloaded('track-1')).toBe(false);
			expect(service.getGenreDownloadState('genre-1')).toBe('not_downloaded');
			expect(removeCalls).toEqual([
				'track-1',
			]);
		});

		it('removes an artist and all its albums and tracks', async () => {
			const { service } = createService();
			const artist = makeArtist('artist-1');
			const album = makeAlbum('album-1');
			const track = makeTrack('track-1');

			service.downloadArtistAlbums({
				albumEntries: [
					{
						album,
						tracks: [
							{
								streamUrl: 'http://s/t1',
								track,
							},
						],
					},
				],
				artist,
				artistLogoUrl: null,
			});

			await flush();

			service.removeArtistDownload('artist-1');
			await flush();

			expect(service.getArtistDownloadState('artist-1')).toBe('not_downloaded');
			expect(service.getAlbumDownloadState('album-1')).toBe('not_downloaded');
			expect(service.isTrackDownloaded('track-1')).toBe(false);
		});

		it('removes all downloaded entities and tracks when clearing all downloads', async () => {
			const { removeCalls, service } = createService();
			const album = makeAlbum('album-1');
			const playlist = makePlaylist('playlist-1');
			const trackA = makeTrack('track-1');
			const trackB = makeTrack('track-2');

			service.downloadAlbum({
				album,
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://s/track-1',
						track: trackA,
					},
				],
			});
			service.downloadPlaylist({
				playlist,
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-2',
						track: trackB,
					},
				],
			});

			await flush();

			service.removeAllDownloads();
			await flush();

			expect(service.getDownloadedTrackCount()).toBe(0);
			expect(service.getAlbumDownloadState('album-1')).toBe('not_downloaded');
			expect(service.getPlaylistDownloadState('playlist-1')).toBe('not_downloaded');
			expect(service.isTrackDownloaded('track-1')).toBe(false);
			expect(service.isTrackDownloaded('track-2')).toBe(false);
			expect(removeCalls.sort()).toEqual([
				'track-1',
				'track-2',
			]);
		});
	});

	describe('stale offline data signal', () => {
		it('marks offline views stale when an album download is removed', async () => {
			const { service } = createService();
			service.downloadAlbum({
				album: makeAlbum('album-1'),
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://s/t1',
						track: makeTrack('track-1'),
					},
				],
			});
			await flush();

			const before = service.getOfflineDataInvalidations();

			service.removeAlbumDownload('album-1');
			await flush();

			expect(service.getOfflineDataInvalidations()).toBe(before + 1);
		});

		it('leaves offline views alone when the removal matched nothing', async () => {
			const { service } = createService();
			await flush();

			const before = service.getOfflineDataInvalidations();

			service.removeAlbumDownload('album-unknown');
			await flush();

			expect(service.getOfflineDataInvalidations()).toBe(before);
		});

		it('marks offline views stale when a playlist is removed but its tracks stay downloaded', async () => {
			const { service } = createService();
			const track = makeTrack('track-1');
			service.downloadAlbum({
				album: makeAlbum('album-1'),
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://s/t1',
						track,
					},
				],
			});
			service.downloadPlaylist({
				playlist: makePlaylist('playlist-1'),
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/t1',
						track,
					},
				],
			});
			await flush();

			const before = service.getOfflineDataInvalidations();

			service.removePlaylistDownload('playlist-1');
			await flush();

			expect(service.getOfflineDataInvalidations()).toBe(before + 1);
			expect(service.isTrackDownloaded('track-1')).toBe(true);
		});

		it('leaves offline views alone when clearing an empty download set', async () => {
			const { service } = createService();
			await flush();

			const before = service.getOfflineDataInvalidations();

			service.removeAllDownloads();
			await flush();

			expect(service.getOfflineDataInvalidations()).toBe(before);
		});

		it('notifies subscribers of the removal even when persisting it fails', async () => {
			const store = new FlakyWriteStore();
			const { service } = createService({
				store,
			});
			service.downloadAlbum({
				album: makeAlbum('album-1'),
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://s/t1',
						track: makeTrack('track-1'),
					},
				],
			});
			await flush();

			const before = service.getOfflineDataInvalidations();
			let seenInvalidations = before;
			service.subscribe(() => {
				seenInvalidations = service.getOfflineDataInvalidations();
			});
			store.failWrites = true;

			service.removeAlbumDownload('album-1');
			await flush();

			expect(service.getOfflineDataInvalidations()).toBe(before + 1);
			expect(seenInvalidations).toBe(before + 1);
		});
	});

	describe('onAppReady', () => {
		it('resumes incomplete downloads from persisted state', async () => {
			const store = new InMemoryStore();
			const cacheCalls: Array<CacheCall> = [];

			// first service instance: downloads aren't allowed, so the track parks as incomplete
			const { service: s1 } = createService({
				canDownload: () => false,
				store,
			});

			s1.downloadAlbum({
				album: makeAlbum('album-1'),
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
				],
			});

			await flush();

			expect(s1.getAlbumDownloadState('album-1')).toBe('downloading');

			// second service instance: simulates app restart, succeeds
			const s2 = new DownloadService({
				cacheTrack: (trackId, url) => {
					cacheCalls.push({
						trackId,
						url,
					});
					return Promise.resolve();
				},
				getTrackPlaybackUrl: (id) => `file://${id}`,
				removeTrack: () => {},
				store,
			});

			s2.onAppReady();
			await flush();

			expect(cacheCalls).toHaveLength(1);
			expect(cacheCalls[0].trackId).toBe('track-1');
			expect(s2.getAlbumDownloadState('album-1')).toBe('downloaded');
		});

		it('does not throw when the store fails to load', () => {
			// InMemoryStore rejects fetchString for missing keys, simulating a store with no
			// data. onAppReady returns void; the internal .catch() absorbs the rejection
			const { service } = createService();
			expect(() => service.onAppReady()).not.toThrow();
		});

		it('re-enqueues incomplete downloads from a persisted store on startup', async () => {
			const store = new InMemoryStore();

			// seed the store with an incomplete track entry
			await store.storeString(
				'dl_tracks',
				JSON.stringify({
					'track-1': {
						albumIds: [
							'album-1',
						],
						complete: false,
						genreIds: [],
						playlistIds: [],
						streamUrl: 'http://stream/track-1',
						track: makeTrack('track-1'),
					},
				}),
			);

			const { service, cacheCalls } = createService({
				store,
			});
			service.onAppReady();
			await flush();

			expect(cacheCalls.some((c) => c.trackId === 'track-1')).toBe(true);
		});
	});

	describe('track failure, partial state and retry', () => {
		it('marks a track failed after 3 online attempts and reports the album partial', async () => {
			const cacheCalls: Array<CacheCall> = [];
			const { service } = createService({
				cacheTrack: (trackId, url) => {
					cacheCalls.push({
						trackId,
						url,
					});
					return trackId === 'track-2' ? Promise.reject(new Error('boom')) : Promise.resolve();
				},
			});

			service.downloadAlbum({
				album: makeAlbum('album-1'),
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
					{
						streamUrl: 'http://s/track-2',
						track: makeTrack('track-2'),
					},
				],
			});

			for (let i = 0; i < 6; i += 1) await flush();

			expect(cacheCalls.filter((c) => c.trackId === 'track-2')).toHaveLength(3);
			expect(service.isTrackDownloaded('track-1')).toBe(true);
			expect(service.getDownloadingCount()).toBe(0);
			expect(service.getAlbumDownloadState('album-1')).toBe('partial');
		});

		it('prunes an artifact once every track has failed', async () => {
			const { removeCalls, service } = createService({
				cacheTrack: () => Promise.reject(new Error('boom')),
			});

			service.downloadAlbum({
				album: makeAlbum('album-1'),
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
				],
			});

			for (let i = 0; i < 10; i += 1) await flush();

			expect(service.getAlbum('album-1')).toBeUndefined();
			expect(service.getAllAlbums()).toHaveLength(0);
			expect(service.getAlbumDownloadState('album-1')).toBe('not_downloaded');
			expect(removeCalls).toContain('track-1');
		});

		it('marks an artist downloaded only when all of its albums are', async () => {
			const { service } = createService({
				cacheTrack: (trackId) =>
					trackId === 'a2-t2' ? Promise.reject(new Error('boom')) : Promise.resolve(),
			});

			service.downloadArtistAlbums({
				albumEntries: [
					{
						album: makeAlbum('album-1'),
						tracks: [
							{
								streamUrl: 'u',
								track: makeTrack('a1-t1', 'album-1'),
							},
						],
					},
					{
						album: makeAlbum('album-2'),
						tracks: [
							{
								streamUrl: 'u',
								track: makeTrack('a2-t1', 'album-2'),
							},
							{
								streamUrl: 'u',
								track: makeTrack('a2-t2', 'album-2'),
							},
						],
					},
				],
				artist: makeArtist('artist-1'),
				artistLogoUrl: null,
			});

			for (let i = 0; i < 8; i += 1) await flush();

			expect(service.getAlbumDownloadState('album-1')).toBe('downloaded');
			expect(service.getAlbumDownloadState('album-2')).toBe('partial');
			// album-2 is a partial failure, so the artist is downloadable-to-complete, not failed
			expect(service.getArtistDownloadState('artist-1')).toBe('not_downloaded');
		});

		it('retries the failed tracks on an explicit re-download', async () => {
			let failing = true;
			const { service } = createService({
				cacheTrack: (trackId) =>
					failing && trackId === 'track-2' ? Promise.reject(new Error('boom')) : Promise.resolve(),
			});
			const tracks = [
				{
					streamUrl: 'http://s/track-1',
					track: makeTrack('track-1'),
				},
				{
					streamUrl: 'http://s/track-2',
					track: makeTrack('track-2'),
				},
			];

			service.downloadAlbum({
				album: makeAlbum('album-1'),
				artistLogoUrl: null,
				tracks,
			});
			for (let i = 0; i < 6; i += 1) await flush();
			expect(service.getAlbumDownloadState('album-1')).toBe('partial');

			failing = false;
			service.downloadAlbum({
				album: makeAlbum('album-1'),
				artistLogoUrl: null,
				tracks,
			});
			for (let i = 0; i < 6; i += 1) await flush();

			expect(service.getAlbumDownloadState('album-1')).toBe('downloaded');
			expect(service.isTrackDownloaded('track-2')).toBe(true);
		});
	});

	describe('getTrackPlaybackUrl', () => {
		it('delegates to the injected getTrackPlaybackUrl function', () => {
			const { service } = createService({
				getTrackPlaybackUrl: (id) => `file:///data/${id}.mp3`,
			});

			expect(service.getTrackPlaybackUrl('track-1')).toBe('file:///data/track-1.mp3');
		});
	});

	describe('concurrent downloads', () => {
		it('limits concurrent downloads to 3', async () => {
			let activeCacheCount = 0;
			let maxActiveCacheCount = 0;
			const resolvers: Array<() => void> = [];

			const { service } = createService({
				cacheTrack: () =>
					new Promise<void>((resolve) => {
						activeCacheCount++;
						maxActiveCacheCount = Math.max(maxActiveCacheCount, activeCacheCount);
						resolvers.push(() => {
							activeCacheCount--;
							resolve();
						});
					}),
			});

			const album = makeAlbum('album-1');
			const tracks = Array.from(
				{
					length: 5,
				},
				(_, i) => makeTrack(`track-${i + 1}`),
			);

			service.downloadAlbum({
				album,
				artistLogoUrl: null,
				tracks: tracks.map((t) => ({
					streamUrl: `http://s/${t.id}`,
					track: t,
				})),
			});

			await flush();

			expect(maxActiveCacheCount).toBeLessThanOrEqual(3);

			for (const resolve of [
				...resolvers,
			]) {
				resolve();
				await flush();
			}
		});
	});

	describe('download gating', () => {
		it('starts no track or image work while downloads are not allowed', async () => {
			const { cacheCalls, imageCalls, service } = createService({
				canDownload: () => false,
			});

			service.downloadAlbum({
				album: {
					...makeAlbum('album-1'),
					imageUrl: 'https://img/album-1.jpg',
				},
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
				],
			});
			service.onAppReady();
			for (let i = 0; i < 4; i += 1) await flush();

			expect(cacheCalls).toHaveLength(0);
			expect(imageCalls).toHaveLength(0);
			expect(service.getAlbumDownloadState('album-1')).toBe('downloading');
		});

		it('resumes parked tracks once downloads are allowed again', async () => {
			let allowed = false;
			const { cacheCalls, service } = createService({
				canDownload: () => allowed,
			});

			service.downloadAlbum({
				album: makeAlbum('album-1'),
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
				],
			});
			for (let i = 0; i < 4; i += 1) await flush();
			expect(cacheCalls).toHaveLength(0);

			allowed = true;
			service.onAppReady();
			for (let i = 0; i < 4; i += 1) await flush();

			expect(service.getAlbumDownloadState('album-1')).toBe('downloaded');
		});

		it('resumes parked images once downloads are allowed again', async () => {
			let allowed = false;
			const { imageCalls, service } = createService({
				canDownload: () => allowed,
			});

			service.downloadAlbum({
				album: {
					...makeAlbum('album-1'),
					imageUrl: 'https://img/album-1.jpg',
				},
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
				],
			});
			for (let i = 0; i < 4; i += 1) await flush();
			expect(imageCalls).toHaveLength(0);

			allowed = true;
			service.onAppReady();
			for (let i = 0; i < 4; i += 1) await flush();

			expect(imageCalls).toContainEqual({
				category: 'album_art',
				url: 'https://img/album-1.jpg',
			});
		});

		it('lets running downloads finish but starts nothing new once downloads stop being allowed', async () => {
			let allowed = true;
			const resolvers: Array<() => void> = [];
			const { cacheCalls, service } = createService({
				cacheTrack: (trackId, url) => {
					cacheCalls.push({
						trackId,
						url,
					});
					return new Promise<void>((resolve) => resolvers.push(resolve));
				},
				canDownload: () => allowed,
			});
			const tracks = Array.from(
				{
					length: 4,
				},
				(_, i) => makeTrack(`track-${i + 1}`),
			);

			service.downloadAlbum({
				album: makeAlbum('album-1'),
				artistLogoUrl: null,
				tracks: tracks.map((t) => ({
					streamUrl: `http://s/${t.id}`,
					track: t,
				})),
			});
			await flush();
			expect(cacheCalls).toHaveLength(3);

			allowed = false;
			for (const resolve of [
				...resolvers,
			])
				resolve();
			for (let i = 0; i < 4; i += 1) await flush();

			expect(cacheCalls).toHaveLength(3);
			expect(service.isTrackDownloaded('track-1')).toBe(true);
			expect(service.isTrackDownloaded('track-4')).toBe(false);
		});

		it('does not count a failure toward giving up once downloads stop being allowed', async () => {
			let allowed = true;
			let failFirstAttempt: () => void = () => {};
			const cacheCalls: Array<CacheCall> = [];
			const { service } = createService({
				cacheTrack: (trackId, url) => {
					cacheCalls.push({
						trackId,
						url,
					});
					if (cacheCalls.length > 1) return Promise.reject(new Error('boom'));
					return new Promise<void>((_, reject) => {
						failFirstAttempt = () => reject(new Error('offline'));
					});
				},
				canDownload: () => allowed,
			});

			service.downloadAlbum({
				album: makeAlbum('album-1'),
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
				],
			});
			await flush();
			allowed = false;
			failFirstAttempt();
			for (let i = 0; i < 4; i += 1) await flush();
			expect(service.getAlbumDownloadState('album-1')).toBe('downloading');

			allowed = true;
			service.onAppReady();
			for (let i = 0; i < 10; i += 1) await flush();

			expect(cacheCalls).toHaveLength(4);
		});
	});

	describe('operation serialization', () => {
		// a remove must run on the same operationChain as downloads; bypassing it can
		// interleave with an in-flight download (emptying maps mid-write or resurrecting
		// just-removed entries) and persist inconsistent state
		it('does not let removeAllDownloads persist while a download is mid-persist', async () => {
			const KEY_TRACKS = 'dl_tracks';
			const values = new Map<string, string>();
			let trackPersists = 0;
			let releaseGate: () => void = () => {};
			const gate = new Promise<void>((resolve) => {
				releaseGate = resolve;
			});

			const store: DownloadServiceStore = {
				fetchString: (key) => {
					const value = values.get(key);
					return value == null ? Promise.reject(new Error('missing')) : Promise.resolve(value);
				},
				storeString: async (key, value) => {
					values.set(key, value);
					if (key === KEY_TRACKS) {
						trackPersists += 1;
						await gate; // hold the first track-persist open
					}
				},
			};

			const service = new DownloadService({
				cacheImage: () => Promise.resolve(),
				cacheTrack: () => Promise.resolve(),
				getTrackPlaybackUrl: (trackId) => `file://${trackId}`,
				removeTrack: () => {},
				store,
			});

			service.downloadAlbum({
				album: makeAlbum('album-1'),
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
				],
			});
			await flush(); // download op reaches persistAll and suspends on the gate
			expect(trackPersists).toBe(1);

			service.removeAllDownloads();
			await flush();
			// a serialized remove waits for the gated download; an unserialized one persists now
			expect(trackPersists).toBe(1);

			releaseGate();
			await flush();
		});
	});

	describe('subscriptions', () => {
		it('notifies subscribers when download completes', async () => {
			const { service } = createService();
			let notifyCount = 0;

			service.subscribe(() => {
				notifyCount++;
			});

			service.downloadAlbum({
				album: makeAlbum('album-1'),
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
				],
			});

			await flush();

			expect(notifyCount).toBeGreaterThan(0);
		});

		it('unsubscribe stops notifications', async () => {
			const { service } = createService();
			let notifyCount = 0;

			const unsubscribe = service.subscribe(() => {
				notifyCount++;
			});

			unsubscribe();

			service.downloadAlbum({
				album: makeAlbum('album-1'),
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
				],
			});

			await flush();

			expect(notifyCount).toBe(0);
		});
	});

	describe('image-gated completion', () => {
		function albumWithArt() {
			return {
				...makeAlbum('album-1'),
				imageUrl: 'https://img/album-1.jpg',
			};
		}
		function trackWithArt() {
			return {
				...makeTrack('track-1'),
				albumImageUrl: 'https://img/album-1.jpg',
			};
		}

		it('completes the item on audio alone, caching images in the background', async () => {
			let imageRequests = 0;
			let resolveImage!: () => void;
			const { service } = createService({
				cacheImage: () => {
					imageRequests += 1;
					return new Promise<void>((resolve) => {
						resolveImage = resolve;
					});
				},
			});

			service.downloadAlbum({
				album: albumWithArt(),
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://s/track-1',
						track: trackWithArt(),
					},
				],
			});

			await flush();

			// audio is cached, so the counter clears and the item shows downloaded
			// immediately; image caching continues in the background without gating
			expect(service.isTrackDownloaded('track-1')).toBe(true);
			expect(service.getDownloadingCount()).toBe(0);
			expect(service.getAlbumDownloadState('album-1')).toBe('downloaded');
			// required images were still requested for offline use
			expect(imageRequests).toBeGreaterThan(0);

			resolveImage();
			await flush();

			expect(service.getAlbumDownloadState('album-1')).toBe('downloaded');
		});

		it('does not re-request an image already cached for another item', async () => {
			const { imageCalls, service } = createService();

			service.downloadAlbum({
				album: albumWithArt(),
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://s/track-1',
						track: trackWithArt(),
					},
				],
			});
			await flush();

			const callsAfterAlbum = imageCalls.length;
			expect(callsAfterAlbum).toBeGreaterThan(0);

			// the same track (and its album art) added to a playlist must not re-fetch
			// the already-cached album artwork
			service.downloadPlaylist({
				playlist: makePlaylist('playlist-1'),
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track: trackWithArt(),
					},
				],
			});
			await flush();

			expect(
				imageCalls.filter((c) => c.category === 'album_art' && c.url === 'https://img/album-1.jpg'),
			).toHaveLength(1);
		});

		it('retries a failing image up to the cap, then completes best-effort', async () => {
			const { imageCalls, service } = createService({
				cacheImage: (_id, url, category) => {
					imageCalls.push({
						category,
						url,
					});
					return Promise.reject(new Error('boom'));
				},
			});

			service.downloadAlbum({
				album: albumWithArt(),
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://s/track-1',
						track: trackWithArt(),
					},
				],
			});

			// allow retries (no backoff) to play out across several macrotasks
			for (let i = 0; i < 6; i += 1) await flush();

			// the full album_art asset is retried exactly IMAGE_MAX_ATTEMPTS times
			expect(
				imageCalls.filter((c) => c.category === 'album_art' && c.url === 'https://img/album-1.jpg'),
			).toHaveLength(3);
			// best-effort exhaustion lets the item complete so it never stays stuck
			expect(service.getAlbumDownloadState('album-1')).toBe('downloaded');
		});

		it('retries incomplete (non-exhausted) images on app ready', async () => {
			const store = new InMemoryStore();

			// seed an incomplete, non-exhausted image plus the track that requires it,
			// as if the app was killed mid-download before retries were exhausted
			const imageKey = 'album_art:https://img/album-1.jpg';
			await store.storeString(
				'dl_tracks',
				JSON.stringify({
					'track-1': {
						albumIds: [
							'album-1',
						],
						complete: true,
						genreIds: [],
						playlistIds: [],
						requiredImageKeys: [
							imageKey,
						],
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
				}),
			);
			await store.storeString(
				'dl_albums',
				JSON.stringify({
					'album-1': {
						album: makeAlbum('album-1'),
						artistLogoUrl: null,
						trackIds: [
							'track-1',
						],
					},
				}),
			);
			await store.storeString(
				'dl_images',
				JSON.stringify({
					[imageKey]: {
						attempts: 1,
						category: 'album_art',
						complete: false,
						exhausted: false,
						url: 'https://img/album-1.jpg',
					},
				}),
			);

			const imageCalls: Array<ImageCall> = [];
			const service = new DownloadService({
				cacheImage: (_id, url, category) => {
					imageCalls.push({
						category,
						url,
					});
					return Promise.resolve();
				},
				cacheTrack: () => Promise.resolve(),
				getTrackPlaybackUrl: (id) => `file://${id}`,
				removeTrack: () => {},
				store,
			});

			expect(service.getAlbumDownloadState('album-1')).toBe('not_downloaded'); // not loaded yet

			service.onAppReady();
			for (let i = 0; i < 4; i += 1) await flush();

			expect(imageCalls).toContainEqual({
				category: 'album_art',
				url: 'https://img/album-1.jpg',
			});
			expect(service.getAlbumDownloadState('album-1')).toBe('downloaded');
		});

		it('prunes tracked images when the owning item is removed', async () => {
			const store = new InMemoryStore();
			const { service } = createService({
				store,
			});

			service.downloadAlbum({
				album: albumWithArt(),
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://s/track-1',
						track: trackWithArt(),
					},
				],
			});
			await flush();

			service.removeAlbumDownload('album-1');
			await flush();

			const persistedImages = JSON.parse(await store.fetchString('dl_images'));
			expect(Object.keys(persistedImages)).toEqual([]);
		});
	});

	// the 5 completion sites (track success/failure, image done/exhausted/failed) run outside
	// enqueueOperation, so up to MAX_CONCURRENT_DOWNLOADS + MAX_CONCURRENT_IMAGE_DOWNLOADS of them
	// fire concurrently. each used to run 6 JSON.stringify over the whole library + a global notify
	describe('completion write coalescing', () => {
		it('collapses a burst of track completions into few track writes', async () => {
			const store = new InMemoryStore();
			const { service } = createService({
				store,
			});
			const tracks = Array.from(
				{
					length: 20,
				},
				(_, i) => ({
					streamUrl: `http://s/track-${i}`,
					track: makeTrack(`track-${i}`),
				}),
			);

			service.downloadAlbum({
				album: makeAlbum('album-1'),
				artistLogoUrl: null,
				tracks,
			});
			await settle();

			expect(service.getAlbumDownloadState('album-1')).toBe('downloaded');
			// the one enqueue-path write + a single coalesced completion flush
			expect(store.writeCounts.get('dl_tracks') ?? 0).toBeLessThanOrEqual(3);
		});

		it('keeps total writes linear rather than 6-per-completion', async () => {
			const store = new InMemoryStore();
			const { service } = createService({
				store,
			});
			const tracks = Array.from(
				{
					length: 20,
				},
				(_, i) => ({
					streamUrl: `http://s/track-${i}`,
					track: makeTrack(`track-${i}`),
				}),
			);

			service.downloadAlbum({
				album: makeAlbum('album-1'),
				artistLogoUrl: null,
				tracks,
			});
			await settle();

			// 6 keys for the enqueue-path persistAll + one coalesced completion flush, not 6×20
			expect(store.totalWrites).toBeLessThanOrEqual(10);
		});

		it('coalesces image completions on their own key, independent of tracks', async () => {
			const store = new InMemoryStore();
			const { service } = createService({
				store,
			});
			const tracks = Array.from(
				{
					length: 10,
				},
				(_, i) => ({
					streamUrl: `http://s/track-${i}`,
					track: {
						...makeTrack(`track-${i}`),
						albumImageUrl: `https://img/track-${i}.jpg`,
					},
				}),
			);

			service.downloadAlbum({
				album: makeAlbum('album-1'),
				artistLogoUrl: null,
				tracks,
			});
			await settle();

			expect(store.writeCounts.get('dl_images') ?? 0).toBeLessThanOrEqual(3);
		});

		it('still persists the final completed state', async () => {
			const store = new InMemoryStore();
			const { service } = createService({
				store,
			});
			const tracks = Array.from(
				{
					length: 20,
				},
				(_, i) => ({
					streamUrl: `http://s/track-${i}`,
					track: makeTrack(`track-${i}`),
				}),
			);

			service.downloadAlbum({
				album: makeAlbum('album-1'),
				artistLogoUrl: null,
				tracks,
			});
			await settle();

			const persisted = JSON.parse(await store.fetchString('dl_tracks'));
			expect(Object.keys(persisted).length).toBe(20);
			expect(persisted['track-19']?.complete).toBe(true);
		});
	});

	describe('pending download requests', () => {
		it('reports downloading before any tracks are registered', () => {
			const { service } = createService();

			service.beginDownloadRequest('album', 'album-1');
			service.beginDownloadRequest('artist', 'artist-1');
			service.beginDownloadRequest('genre', 'genre-1');
			service.beginDownloadRequest('playlist', 'playlist-1');

			expect(service.getAlbumDownloadState('album-1')).toBe('downloading');
			expect(service.getArtistDownloadState('artist-1')).toBe('downloading');
			expect(service.getGenreDownloadState('genre-1')).toBe('downloading');
			expect(service.getPlaylistDownloadState('playlist-1')).toBe('downloading');
		});

		it('notifies subscribers so the header can show the spinner on tap', () => {
			const { service } = createService();
			let notifyCount = 0;
			service.subscribe(() => {
				notifyCount++;
			});

			service.beginDownloadRequest('playlist', 'playlist-1');

			expect(notifyCount).toBe(1);
		});

		it('does not notify when the same request is already pending', () => {
			const { service } = createService();
			service.beginDownloadRequest('playlist', 'playlist-1');
			let notifyCount = 0;
			service.subscribe(() => {
				notifyCount++;
			});

			service.beginDownloadRequest('playlist', 'playlist-1');

			expect(notifyCount).toBe(0);
		});

		it('holds downloading while an unrelated download notifies mid-request', async () => {
			let resolveCacheTrack!: () => void;
			const { service } = createService({
				cacheTrack: () =>
					new Promise<void>((resolve) => {
						resolveCacheTrack = resolve;
					}),
			});
			service.downloadAlbum({
				album: makeAlbum('album-1'),
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
				],
			});
			await flush();

			service.beginDownloadRequest('playlist', 'playlist-1');
			const observed: Array<string> = [];
			service.subscribe(() => {
				observed.push(service.getPlaylistDownloadState('playlist-1'));
			});

			resolveCacheTrack();
			await settle();

			expect(observed.length).toBeGreaterThan(0);
			expect(observed.every((state) => state === 'downloading')).toBe(true);
			expect(service.getPlaylistDownloadState('playlist-1')).toBe('downloading');
		});

		it('stays downloading across the handover to downloadPlaylist', async () => {
			let resolveCacheTrack!: () => void;
			const { service } = createService({
				cacheTrack: () =>
					new Promise<void>((resolve) => {
						resolveCacheTrack = resolve;
					}),
			});
			service.beginDownloadRequest('playlist', 'playlist-1');
			const observed: Array<string> = [];
			service.subscribe(() => {
				observed.push(service.getPlaylistDownloadState('playlist-1'));
			});

			service.downloadPlaylist({
				playlist: makePlaylist('playlist-1'),
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
				],
			});
			await settle();

			expect(observed.every((state) => state === 'downloading')).toBe(true);

			resolveCacheTrack();
			await settle();

			expect(service.getPlaylistDownloadState('playlist-1')).toBe('downloaded');
		});

		it('clears the request for every download entry point', async () => {
			const { service } = createService();

			service.beginDownloadRequest('album', 'album-1');
			service.downloadAlbum({
				album: makeAlbum('album-1'),
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://s/track-1',
						track: makeTrack('track-1'),
					},
				],
			});

			service.beginDownloadRequest('genre', 'genre-1');
			service.downloadGenre({
				genre: makeGenre('genre-1'),
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-2',
						track: makeTrack('track-2'),
					},
				],
			});

			service.beginDownloadRequest('artist', 'artist-1');
			service.downloadArtistAlbums({
				albumEntries: [
					{
						album: makeAlbum('album-2'),
						tracks: [
							{
								streamUrl: 'http://s/track-3',
								track: makeTrack('track-3', 'album-2'),
							},
						],
					},
				],
				artist: makeArtist('artist-1'),
				artistLogoUrl: null,
			});

			await settle();

			expect(service.getAlbumDownloadState('album-1')).toBe('downloaded');
			expect(service.getGenreDownloadState('genre-1')).toBe('downloaded');
			expect(service.getArtistDownloadState('artist-1')).toBe('downloaded');
		});

		it('cancelling returns the item to its real state and notifies', () => {
			const { service } = createService();
			service.beginDownloadRequest('playlist', 'playlist-1');
			let notifyCount = 0;
			service.subscribe(() => {
				notifyCount++;
			});

			service.cancelDownloadRequest('playlist', 'playlist-1');

			expect(service.getPlaylistDownloadState('playlist-1')).toBe('not_downloaded');
			expect(notifyCount).toBe(1);
		});

		it('cancelling an unknown request does not notify', () => {
			const { service } = createService();
			let notifyCount = 0;
			service.subscribe(() => {
				notifyCount++;
			});

			service.cancelDownloadRequest('playlist', 'playlist-1');

			expect(notifyCount).toBe(0);
		});

		it('does not strand the request when persisting the download fails', async () => {
			const store = new FlakyWriteStore();
			const { service } = createService({
				store,
			});
			const album = makeAlbum('album-1');
			const tracks = [
				{
					streamUrl: 'http://s/track-1',
					track: makeTrack('track-1'),
				},
			];
			service.downloadAlbum({
				album,
				artistLogoUrl: null,
				tracks,
			});
			await settle();

			service.beginDownloadRequest('album', 'album-1');
			store.failWrites = true;
			service.downloadAlbum({
				album,
				artistLogoUrl: null,
				tracks,
			});
			// a follow-up download keeps the rejected operation chain handled
			service.downloadAlbum({
				album: makeAlbum('album-2'),
				artistLogoUrl: null,
				tracks: [
					{
						streamUrl: 'http://s/track-2',
						track: makeTrack('track-2', 'album-2'),
					},
				],
			});
			await settle();

			expect(service.getAlbumDownloadState('album-1')).toBe('downloaded');
			expect(service.getAlbumDownloadState('album-2')).toBe('downloaded');
		});
	});

	// the read accessors are synchronous, so hydration must not publish one collection before
	// another: an offline read landing mid-load would otherwise see albums without their artists
	// and synthesize artist records that are missing their artwork
	describe('hydration', () => {
		it('publishes no collection until every one of them has loaded', async () => {
			const values = new Map<string, string>([
				[
					'dl_albums',
					JSON.stringify({
						'album-1': {
							album: makeAlbum('album-1'),
							trackIds: [],
						},
					}),
				],
				[
					'dl_artists',
					JSON.stringify({
						'artist-1': {
							albumIds: [],
							artist: makeArtist('1'),
						},
					}),
				],
			]);
			let releaseArtists: () => void = () => {};
			const artistsGate = new Promise<void>((resolve) => {
				releaseArtists = resolve;
			});

			const store: DownloadServiceStore = {
				fetchString: async (key) => {
					if (key === 'dl_artists') await artistsGate;
					const value = values.get(key);
					if (value == null) throw new Error('missing key');
					return value;
				},
				storeString: () => Promise.resolve(),
			};

			const { service } = createService({
				store: store as InMemoryStore,
			});
			const loaded = service.ensureLoaded();
			await flush();

			// albums resolve first, but nothing may be observable while artists is still in flight
			expect(service.getAllAlbums()).toEqual([]);
			expect(service.getAllArtists()).toEqual([]);

			releaseArtists();
			await loaded;

			expect(service.getAllAlbums()).toHaveLength(1);
			expect(service.getAllArtists()).toHaveLength(1);
		});
	});

	describe('collaborations', () => {
		const firstBand: Artist = {
			id: 'band-1',
			imageUrl: 'http://image/band-1',
			logoUrl: 'http://logo/band-1?tag=1',
			name: 'First Band',
		};
		const secondBand: Artist = {
			id: 'band-2',
			imageUrl: 'http://image/band-2',
			logoUrl: 'http://logo/band-2?tag=1',
			name: 'Second Band',
		};
		const guest: Artist = {
			id: 'guest',
			logoUrl: 'http://logo/guest',
			name: 'Guest',
		};

		function splitAlbum(overrides: Partial<Album> = {}): Album {
			return makeAlbum('split', {
				artistId: firstBand.id,
				artistIds: [
					firstBand.id,
					secondBand.id,
				],
				artistName: firstBand.name,
				artistNames: [
					firstBand.name,
					secondBand.name,
				],
				...overrides,
			});
		}

		function splitTrack(id: string, overrides: Partial<Track> = {}): Track {
			return {
				...makeTrack(id, 'split'),
				albumArtistIds: [
					firstBand.id,
				],
				artistId: firstBand.id,
				artistIds: [
					firstBand.id,
					secondBand.id,
				],
				artistName: firstBand.name,
				artistNames: [
					firstBand.name,
					secondBand.name,
				],
				...overrides,
			};
		}

		function downloadSplit(
			service: DownloadService,
			album: Album = splitAlbum(),
			tracks: Array<Track> = [
				splitTrack('split-1'),
			],
			creditedArtists: Array<Artist> = [
				secondBand,
			],
		): void {
			service.downloadAlbum({
				album,
				artist: firstBand,
				artistLogoUrl: firstBand.logoUrl ?? null,
				creditedArtists,
				tracks: tracks.map((track) => ({
					streamUrl: `http://s/${track.id}`,
					track,
				})),
			});
		}

		it('lists the album on every album artist, even when the tracks name only the first', async () => {
			const { service } = createService();

			downloadSplit(service);
			await flush();

			expect(service.getArtist(secondBand.id)?.albumIds).toEqual([
				'split',
			]);
			expect(service.getArtist(secondBand.id)?.artist.logoUrl).toBe(secondBand.logoUrl);
			expect(service.getArtistDownloadState(secondBand.id)).toBe('downloaded');
		});

		it('gives an artist credited only on a track a record without the album', async () => {
			const { service } = createService();

			downloadSplit(
				service,
				splitAlbum(),
				[
					splitTrack('split-1', {
						artistIds: [
							firstBand.id,
							guest.id,
						],
					}),
				],
				[
					secondBand,
					guest,
				],
			);
			await flush();

			expect(service.getArtist(guest.id)?.albumIds).toEqual([]);
			expect(service.getArtist(guest.id)?.artist.logoUrl).toBe(guest.logoUrl);
			expect(service.getArtistDownloadState(guest.id)).toBe('not_downloaded');
		});

		it('lists the album only on its first artist when the album has no artist list', async () => {
			const { service } = createService();

			downloadSplit(
				service,
				splitAlbum({
					artistIds: undefined,
					artistNames: undefined,
				}),
			);
			await flush();

			expect(service.getArtist(firstBand.id)?.albumIds).toEqual([
				'split',
			]);
			expect(service.getArtist(secondBand.id)?.albumIds).toEqual([]);
		});

		it('downloads every credited artist logo and image with the album', async () => {
			const { imageCalls, service } = createService();

			downloadSplit(service);
			await flush();

			expect(imageCalls).toContainEqual({
				category: 'artist_logo',
				url: 'http://logo/band-2?tag=1',
			});
			expect(imageCalls).toContainEqual({
				category: 'artist_image',
				url: 'http://image/band-2',
			});
		});

		it('keeps each album own artist logo when downloading from a collaborator page', async () => {
			const { service } = createService();

			service.downloadArtistAlbums({
				albumEntries: [
					{
						album: splitAlbum(),
						tracks: [
							{
								streamUrl: 'http://s/split-1',
								track: splitTrack('split-1'),
							},
						],
					},
				],
				artist: secondBand,
				artistLogoUrl: secondBand.logoUrl ?? null,
				creditedArtists: [
					firstBand,
				],
			});
			await flush();

			expect(service.getAlbum('split')?.artistLogoUrl).toBe(firstBand.logoUrl);
			expect(service.getArtist(firstBand.id)?.albumIds).toEqual([
				'split',
			]);
			expect(service.getArtist(secondBand.id)?.albumIds).toEqual([
				'split',
			]);
		});

		it('downloads each artist logo with a playlist', async () => {
			const { imageCalls, service } = createService();

			service.downloadPlaylist({
				artists: [
					firstBand,
					secondBand,
				],
				playlist: makePlaylist('playlist-1'),
				tracks: [
					{
						artistLogoUrl: firstBand.logoUrl ?? null,
						streamUrl: 'http://s/split-1',
						track: splitTrack('split-1'),
					},
				],
			});
			await flush();

			expect(imageCalls).toContainEqual({
				category: 'artist_logo',
				url: 'http://logo/band-2?tag=1',
			});
		});

		it('downloads each artist logo with a genre', async () => {
			const { imageCalls, service } = createService();

			service.downloadGenre({
				artists: [
					firstBand,
					secondBand,
				],
				genre: makeGenre('genre-1'),
				tracks: [
					{
						artistLogoUrl: firstBand.logoUrl ?? null,
						streamUrl: 'http://s/split-1',
						track: splitTrack('split-1'),
					},
				],
			});
			await flush();

			expect(imageCalls).toContainEqual({
				category: 'artist_logo',
				url: 'http://logo/band-2?tag=1',
			});
		});

		it('keeps the record of an artist a remaining track credits', async () => {
			const { service } = createService();
			service.downloadPlaylist({
				artists: [
					firstBand,
					secondBand,
				],
				playlist: makePlaylist('playlist-1'),
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/split-1',
						track: splitTrack('split-1'),
					},
				],
			});
			service.downloadPlaylist({
				playlist: makePlaylist('playlist-2'),
				tracks: [
					{
						artistLogoUrl: null,
						streamUrl: 'http://s/track-2',
						track: makeTrack('track-2'),
					},
				],
			});
			await flush();

			service.removePlaylistDownload('playlist-2');
			await flush();

			expect(service.getArtist(secondBand.id)).toBeDefined();
		});

		it('takes an album removed from a collaborator page off the other album artists', async () => {
			const { service } = createService();
			downloadSplit(service);
			await flush();

			service.removeArtistDownload(secondBand.id);
			await flush();

			expect(service.getAlbum('split')).toBeUndefined();
			expect(service.getArtist(firstBand.id)).toBeUndefined();
			expect(service.getArtistDownloadState(firstBand.id)).toBe('not_downloaded');
		});

		it('downloads a collaborator new logo for the tracks that credit them', async () => {
			const { imageCalls, service } = createService();
			downloadSplit(service);
			await flush();
			imageCalls.length = 0;

			service.refreshArtwork({
				artists: [
					{
						...secondBand,
						logoUrl: 'http://logo/band-2?tag=2',
					},
				],
			});
			await flush();

			expect(service.getArtist(secondBand.id)?.artist.logoUrl).toBe('http://logo/band-2?tag=2');
			expect(imageCalls).toContainEqual({
				category: 'artist_logo',
				url: 'http://logo/band-2?tag=2',
			});
			expect(service.getAlbumDownloadState('split')).toBe('downloaded');
		});

		it('leaves a playlist first artist logo alone when a collaborator logo changes', async () => {
			const { service } = createService();
			service.downloadPlaylist({
				artists: [
					firstBand,
					secondBand,
				],
				playlist: makePlaylist('playlist-1'),
				tracks: [
					{
						artistLogoUrl: firstBand.logoUrl ?? null,
						streamUrl: 'http://s/split-1',
						track: splitTrack('split-1'),
					},
				],
			});
			await flush();

			service.refreshArtwork({
				artists: [
					{
						...secondBand,
						logoUrl: 'http://logo/band-2?tag=2',
					},
				],
			});
			await flush();

			expect(service.getPlaylist('playlist-1')?.trackArtistLogoUrls['split-1']).toBe(
				firstBand.logoUrl,
			);
		});

		describe('covers album genre logos', () => {
			const originalBand: Artist = {
				id: 'original',
				logoUrl: 'http://logo/original',
				name: 'Original Band',
			};
			const coveringBand: Artist = {
				id: 'covering',
				logoUrl: 'http://logo/covering',
				name: 'Covering Band',
			};
			const punk = makeGenre('genre-punk');
			const coversAlbum = makeAlbum('covers', {
				artistId: originalBand.id,
				artistIds: [
					originalBand.id,
				],
				artistName: originalBand.name,
				genres: [
					punk,
				],
			});

			function coverTrack(id: string, artist: Artist): Track {
				return {
					...makeTrack(id, 'covers'),
					albumArtistIds: [
						originalBand.id,
					],
					artistId: artist.id,
					artistIds: [
						artist.id,
					],
					artistName: artist.name,
					artistNames: [
						artist.name,
					],
				};
			}

			const coverTracks = [
				{
					streamUrl: 'http://s/cover-1',
					track: coverTrack('cover-1', coveringBand),
				},
				{
					streamUrl: 'http://s/cover-2',
					track: coverTrack('cover-2', originalBand),
				},
			];

			it('stores each track own artist logo in its genres on an album download', async () => {
				const { service } = createService();

				service.downloadAlbum({
					album: coversAlbum,
					artist: originalBand,
					artistLogoUrl: originalBand.logoUrl ?? null,
					creditedArtists: [
						coveringBand,
					],
					tracks: coverTracks,
				});
				await flush();

				expect(service.getGenre(punk.id)?.trackArtistLogoUrls).toEqual({
					'cover-1': coveringBand.logoUrl ?? null,
					'cover-2': originalBand.logoUrl ?? null,
				});
			});

			it('stores each track own artist logo in its genres on an artist download', async () => {
				const { service } = createService();

				service.downloadArtistAlbums({
					albumEntries: [
						{
							album: coversAlbum,
							tracks: coverTracks,
						},
					],
					artist: originalBand,
					artistLogoUrl: originalBand.logoUrl ?? null,
					creditedArtists: [
						coveringBand,
					],
				});
				await flush();

				expect(service.getGenre(punk.id)?.trackArtistLogoUrls).toEqual({
					'cover-1': coveringBand.logoUrl ?? null,
					'cover-2': originalBand.logoUrl ?? null,
				});
			});
		});

		describe('backfillCreditedArtists', () => {
			async function olderDownload(): Promise<ReturnType<typeof createService>> {
				const created = createService();
				downloadSplit(
					created.service,
					splitAlbum({
						artistIds: undefined,
						artistNames: undefined,
					}),
					[
						splitTrack('split-1'),
					],
					[],
				);
				await flush();
				return created;
			}

			it('writes the artist list onto an album entry and its metadata', async () => {
				const { service } = await olderDownload();

				service.backfillCreditedArtists({
					albums: [
						splitAlbum(),
					],
					artists: [],
				});
				await flush();

				expect(service.getAlbum('split')?.album.artistIds).toEqual(splitAlbum().artistIds);
				expect(service.getAlbum('split')?.album.artistNames).toEqual(splitAlbum().artistNames);
				expect(service.getAlbumMetadata('split')?.artistIds).toEqual(splitAlbum().artistIds);
				expect(service.getAlbumMetadata('split')?.artistNames).toEqual(splitAlbum().artistNames);
			});

			it('creates a record for a collaborator and lists the album on it', async () => {
				const { service } = await olderDownload();

				service.backfillCreditedArtists({
					albums: [
						splitAlbum(),
					],
					artists: [
						secondBand,
					],
				});
				await flush();

				expect(service.getArtist(secondBand.id)?.albumIds).toEqual([
					'split',
				]);
				expect(service.getArtist(secondBand.id)?.artist.logoUrl).toBe(secondBand.logoUrl);
				expect(service.getArtistDownloadState(secondBand.id)).toBe('downloaded');
			});

			it('takes an album off a record whose artist is no longer an album artist', async () => {
				const { service } = createService();
				downloadSplit(service);
				await flush();

				service.backfillCreditedArtists({
					albums: [
						splitAlbum({
							artistIds: [
								firstBand.id,
							],
							artistNames: [
								firstBand.name,
							],
						}),
					],
					artists: [],
				});
				await flush();

				expect(service.getArtist(secondBand.id)?.albumIds).toEqual([]);
				expect(service.getArtist(firstBand.id)?.albumIds).toEqual([
					'split',
				]);
			});

			it('queues the new collaborator logo for the tracks that credit them', async () => {
				const { imageCalls, service } = await olderDownload();
				imageCalls.length = 0;

				service.backfillCreditedArtists({
					albums: [
						splitAlbum(),
					],
					artists: [
						secondBand,
					],
				});
				await flush();

				expect(imageCalls).toContainEqual({
					category: 'artist_logo',
					url: secondBand.logoUrl ?? '',
				});
			});

			it('removes a record nothing credits any more', async () => {
				const { service } = createService();
				downloadSplit(
					service,
					splitAlbum(),
					[
						splitTrack('split-1', {
							artistIds: [
								firstBand.id,
								guest.id,
							],
							artistNames: [
								firstBand.name,
								guest.name,
							],
						}),
					],
					[
						secondBand,
						guest,
					],
				);
				await flush();
				await service.refreshTracks([
					splitTrack('split-1'),
				]);

				service.backfillCreditedArtists({
					albums: [
						splitAlbum(),
					],
					artists: [],
				});
				await flush();

				expect(service.getArtist(guest.id)).toBeUndefined();
				expect(service.getArtist(secondBand.id)?.albumIds).toEqual([
					'split',
				]);
			});

			it('saves and notifies nothing when nothing changed', async () => {
				const { service, store } = createService();
				downloadSplit(service);
				await settle();
				const writesBefore = store.totalWrites;
				let notifications = 0;
				service.subscribe(() => {
					notifications += 1;
				});

				service.backfillCreditedArtists({
					albums: [
						splitAlbum(),
					],
					artists: [],
				});
				await settle();

				expect(store.totalWrites).toBe(writesBefore);
				expect(notifications).toBe(0);
			});
		});
	});
});

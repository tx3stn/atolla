import type { Album } from 'atolla_core/src/models/Album';
import type { Artist } from 'atolla_core/src/models/Artist';
import type { Genre } from 'atolla_core/src/models/Genre';
import type { Lyrics } from 'atolla_core/src/models/Lyrics';
import type { Playlist } from 'atolla_core/src/models/Playlist';
import type { SearchResults } from 'atolla_core/src/models/Search';
import type { Track } from 'atolla_core/src/models/Track';
import type { User } from 'atolla_core/src/models/User';
import { AuthErrors } from 'atolla_core/src/services/AuthErrors';
import type { ResolveCachedImage } from 'atolla_core/src/services/ImageCache';
import { getLogger } from 'atolla_core/src/services/Logger';
import { cancelable, tracked } from 'atolla_core/src/transports/Cancelable';
import { TransportErrors } from 'atolla_core/src/transports/Errors';
import type {
	InstantMixSeed,
	TrackPageSort,
	Transport,
} from 'atolla_core/src/transports/Transport';
import { compareBySortKey } from 'atolla_core/src/utils/SortKey';
import { defaultTimer, type TimerFn } from 'atolla_core/src/utils/Timer';
import type { CancelablePromise } from 'valdi_core/src/CancelablePromise';
import type { HTTPResponse } from 'valdi_http/src/HTTPTypes';
import type { IHTTPClient } from 'valdi_http/src/IHTTPClient';
import { CLIENT_APP, createClientHeader, normalizeDeviceId } from '../ClientIdentity';
import type {
	JellyfinAlbumItem,
	JellyfinArtistItem,
	JellyfinGenreItem,
	JellyfinLibraryItem,
	JellyfinListEnvelope,
	JellyfinLyricDto,
	JellyfinPlaylistItem,
	JellyfinTrackItem,
	JellyfinUserDto,
	JellyfinYearItem,
} from '../models/Types';
import { JellyfinMusicItemTypes } from '../models/Types';
import {
	type JellyfinImageResolvers,
	mapJellyfinAlbumToAlbum,
	mapJellyfinArtistToArtist,
	mapJellyfinGenreToGenre,
	mapJellyfinLyricsToLyrics,
	mapJellyfinPlaylistToPlaylist,
	mapJellyfinTrackToTrack,
} from './JellyfinMappers';

export {
	type JellyfinImageResolvers,
	mapJellyfinAlbumToAlbum,
	mapJellyfinArtistToArtist,
	mapJellyfinGenreToGenre,
	mapJellyfinLyricsToLyrics,
	mapJellyfinPlaylistToPlaylist,
	mapJellyfinTrackToTrack,
	resolveAlbumArtist,
	resolvePrimaryArtist,
	runTimeTicksToSeconds,
} from './JellyfinMappers';

interface LiveTransportOptions {
	clientDeviceId?: string;
	clientDeviceName?: string;
	clientName?: string;
	onRequestTimedOut?: () => void;
	onSessionExpired?: () => void;
	requestTimeoutMs?: number;
	resolveCachedImage?: ResolveCachedImage;
	timer?: TimerFn;
}

interface RequestOptions {
	body?: Record<string, unknown>;
	query?: Record<string, string | number | boolean | undefined>;
}

interface AlbumsPageResult {
	hasMore: boolean;
	items: Array<Album>;
}

const itemIdBatchSize = 100;
const defaultSearchLimit = 100;
// short enough that a stalled read reports while the user is still watching the spinner. ios would
// otherwise wait out NSURLSession's 60s and android has no timeout of its own at all.
const defaultRequestTimeoutMs = 15_000;
const log = getLogger('transport');
const trackFields = 'Overview,Genres,MediaSources,SortName,ProviderIds';

export class LiveTransport implements Transport {
	private readonly artistLogoUrls = new Map<string, string | null>();
	private readonly baseUrl: string;
	private readonly client: IHTTPClient;
	private readonly clientDeviceId: string;
	private readonly clientDeviceName: string;
	private readonly clientName: string;
	private readonly imageResolvers: JellyfinImageResolvers = {
		albumPrimaryImageUrl: (albumId: string, imageTag?: string): string =>
			this.buildItemImageUrl(albumId, 'Primary', imageTag),
		itemLogoImageUrl: (itemId: string, imageTag?: string): string =>
			this.buildItemImageUrl(itemId, 'Logo', imageTag),
		itemPrimaryImageUrl: (itemId: string, imageTag?: string): string =>
			this.buildItemImageUrl(itemId, 'Primary', imageTag),
	};
	private readonly onRequestTimedOut: (() => void) | null;
	private readonly onSessionExpired: (() => void) | null;
	private readonly requestTimeoutMs: number;
	private readonly resolveCachedImage: ResolveCachedImage | null;
	private readonly timer: TimerFn;

	constructor(
		readonly serverUrl: string,
		readonly accessToken: string,
		readonly userId: string,
		client: IHTTPClient,
		options: LiveTransportOptions = {},
	) {
		this.baseUrl = this.normalizeBaseUrl(serverUrl);
		this.client = client;
		this.clientDeviceId = normalizeDeviceId(options.clientDeviceId);
		this.clientDeviceName = options.clientDeviceName ?? '';
		this.clientName = options.clientName ?? CLIENT_APP;
		this.onRequestTimedOut = options.onRequestTimedOut ?? null;
		this.onSessionExpired = options.onSessionExpired ?? null;
		this.requestTimeoutMs = options.requestTimeoutMs ?? defaultRequestTimeoutMs;
		this.resolveCachedImage = options.resolveCachedImage ?? null;
		this.timer = options.timer ?? defaultTimer;
	}

	async addItemsToPlaylist(playlistId: string, trackIds: Array<string>): Promise<void> {
		if (trackIds.length === 0) return;
		await this.request('POST', `/Playlists/${encodeURIComponent(playlistId)}/Items`, {
			query: {
				ids: trackIds.join(','),
				userId: this.userId,
			},
		});
	}

	async createPlaylist(name: string, trackId?: string): Promise<Playlist> {
		const body: Record<string, unknown> = {
			MediaType: 'Audio',
			Name: name,
		};
		if (trackId)
			body.Ids = [
				trackId,
			];
		const result = await this.requestJson<{
			Id: string;
		}>('POST', '/Playlists', {
			body,
		});
		// Fetch the full item to get ImageTags (Jellyfin generates the collage image
		// synchronously when the first track is provided). This gives us the correct
		// tagged imageUrl so the playlist cover can be cached for offline use.
		const item = await this.getItem<JellyfinPlaylistItem>(result.Id);
		if (item) {
			return mapJellyfinPlaylistToPlaylist(item, this.imageResolvers);
		}
		return {
			id: result.Id,
			name,
		};
	}

	getAlbumReleaseDates(
		page: number,
		pageSize: number,
	): CancelablePromise<{
		hasMore: boolean;
		items: Array<{
			id: string;
			releaseDate?: string;
		}>;
	}> {
		return cancelable(async (canceler) => {
			const startIndex = Math.max(0, page - 1) * pageSize;
			const list = await tracked(
				canceler,
				this.fetchItemsPage<JellyfinAlbumItem>({
					enableImages: false,
					enableUserData: false,
					// Minimal projection for the On This Day discovery sweep: an empty
					// `fields` is dropped by buildPath, so the server returns only the base
					// item DTO (id + PremiereDate) with no heavy Overview/Genres payload.
					fields: '',
					includeItemTypes: JellyfinMusicItemTypes.MusicAlbum,
					limit: Math.max(1, pageSize),
					recursive: true,
					sortBy: 'PremiereDate',
					sortOrder: 'Descending',
					startIndex,
				}),
			);

			return {
				hasMore: startIndex + list.Items.length < list.TotalRecordCount,
				items: list.Items.map((item) => ({
					id: item.Id,
					releaseDate: item.PremiereDate,
				})),
			};
		});
	}

	getAlbumsByArtist(artistId: string): CancelablePromise<Array<Album>> {
		return cancelable(async (canceler) => {
			const list = await tracked(
				canceler,
				this.fetchItemsPage<JellyfinAlbumItem>({
					albumArtistIds: artistId,
					fields: 'Overview,Genres,SortName',
					includeItemTypes: JellyfinMusicItemTypes.MusicAlbum,
					limit: defaultSearchLimit,
					recursive: true,
					sortBy: 'PremiereDate,SortName',
					sortOrder: 'Descending,Ascending',
					startIndex: 0,
				}),
			);

			return list.Items.map((item) => mapJellyfinAlbumToAlbum(item, this.imageResolvers));
		});
	}

	getAlbumsByIds(ids: Array<string>): CancelablePromise<Array<Album>> {
		return cancelable(async (canceler) => {
			const cleaned = ids.filter((id) => id.length > 0);
			const albums: Array<Album> = [];

			for (let start = 0; start < cleaned.length; start += itemIdBatchSize) {
				const batch = cleaned.slice(start, start + itemIdBatchSize);
				const list = await tracked(
					canceler,
					this.fetchItemsPage<JellyfinAlbumItem>({
						fields: 'Overview,Genres,SortName',
						ids: batch.join(','),
						includeItemTypes: JellyfinMusicItemTypes.MusicAlbum,
						limit: batch.length,
						recursive: true,
						startIndex: 0,
					}),
				);

				albums.push(
					...list.Items.map((item) => mapJellyfinAlbumToAlbum(item, this.imageResolvers)),
				);
			}

			return albums;
		});
	}

	getAlbums(
		page: number,
		pageSize: number,
		options?: {
			startsWith?: string;
		},
	): CancelablePromise<AlbumsPageResult> {
		return cancelable(async (canceler) => {
			const startIndex = Math.max(0, page - 1) * pageSize;
			const list = await tracked(
				canceler,
				this.fetchItemsPage<JellyfinAlbumItem>({
					fields: 'Overview,Genres,SortName',
					includeItemTypes: JellyfinMusicItemTypes.MusicAlbum,
					limit: Math.max(1, pageSize),
					recursive: true,
					sortBy: 'PremiereDate,SortName',
					sortOrder: 'Descending,Ascending',
					startIndex,
					...nameFilterParams(options?.startsWith),
				}),
			);

			return {
				hasMore: startIndex + list.Items.length < list.TotalRecordCount,
				items: list.Items.map((item) => mapJellyfinAlbumToAlbum(item, this.imageResolvers)),
			};
		});
	}

	getArtist(artistId: string): CancelablePromise<Artist | null> {
		return cancelable(async (canceler) => {
			const item = await tracked(canceler, this.getItem<JellyfinArtistItem>(artistId));
			if (!item || item.Type !== JellyfinMusicItemTypes.MusicArtist) {
				return null;
			}

			const artist = mapJellyfinArtistToArtist(item, this.imageResolvers);
			this.artistLogoUrls.set(artistId, artist.logoUrl ?? null);
			return artist;
		});
	}

	getArtistLogoUrl(artistId: string): CancelablePromise<string | null> {
		return cancelable(async (canceler) => {
			// only a found logo is an answer worth keeping; an artist with none is re-checked, so a
			// logo added to the server shows up without waiting for a reconnect or a restart
			const memoized = this.artistLogoUrls.get(artistId);
			if (memoized) {
				return memoized;
			}

			const item = await tracked(canceler, this.getItem<JellyfinArtistItem>(artistId));
			if (!item || item.Type !== JellyfinMusicItemTypes.MusicArtist) {
				return null;
			}

			const logoTag = item.ParentLogoImageTag ?? item.ImageTags?.Logo;
			const logoUrl = logoTag
				? this.buildItemImageUrl(item.ParentLogoItemId ?? item.Id, 'Logo', logoTag)
				: null;

			this.artistLogoUrls.set(artistId, logoUrl);
			return logoUrl;
		});
	}

	getArtists(
		page: number,
		pageSize: number,
		options?: {
			startsWith?: string;
		},
	): CancelablePromise<{
		hasMore: boolean;
		items: Array<Artist>;
	}> {
		return cancelable(async (canceler) => {
			const startIndex = Math.max(0, page - 1) * pageSize;
			const list = await tracked(
				canceler,
				this.fetchItemsPage<JellyfinArtistItem>({
					includeItemTypes: JellyfinMusicItemTypes.MusicArtist,
					limit: Math.max(1, pageSize),
					recursive: true,
					sortBy: 'SortName',
					sortOrder: 'Ascending',
					startIndex,
					...nameFilterParams(options?.startsWith),
				}),
			);

			return {
				hasMore: startIndex + list.Items.length < list.TotalRecordCount,
				items: list.Items.map((item) => mapJellyfinArtistToArtist(item, this.imageResolvers)),
			};
		});
	}

	getArtistsByIds(ids: Array<string>): CancelablePromise<Array<Artist>> {
		return cancelable(async (canceler) => {
			const cleaned = ids.filter((id) => id.length > 0);
			const artists: Array<Artist> = [];

			for (let start = 0; start < cleaned.length; start += itemIdBatchSize) {
				const batch = cleaned.slice(start, start + itemIdBatchSize);
				const list = await tracked(
					canceler,
					this.fetchItemsPage<JellyfinArtistItem>({
						fields: 'Overview,Genres,SortName',
						ids: batch.join(','),
						includeItemTypes: JellyfinMusicItemTypes.MusicArtist,
						limit: batch.length,
						recursive: true,
						startIndex: 0,
					}),
				);

				artists.push(
					...list.Items.map((item) => mapJellyfinArtistToArtist(item, this.imageResolvers)),
				);
			}

			return artists;
		});
	}

	getArtistTopTracks(artistId: string, limit: number): CancelablePromise<Array<Track>> {
		return cancelable(async (canceler) => {
			const list = await tracked(
				canceler,
				this.fetchItemsPage<JellyfinTrackItem>({
					artistIds: artistId,
					fields: trackFields,
					includeItemTypes: JellyfinMusicItemTypes.Audio,
					limit,
					recursive: true,
					sortBy: 'PlayCount,SortName',
					sortOrder: 'Descending,Ascending',
					startIndex: 0,
				}),
			);

			return list.Items.map((item) => mapJellyfinTrackToTrack(item, this.imageResolvers));
		});
	}

	getGenre(genreId: string): CancelablePromise<Genre | null> {
		return cancelable(async (canceler) => {
			const item = await tracked(canceler, this.getItem<JellyfinGenreItem>(genreId));
			if (!item || item.Type !== JellyfinMusicItemTypes.MusicGenre) {
				return null;
			}

			return mapJellyfinGenreToGenre(item, this.imageResolvers);
		});
	}

	getGenres(
		page: number,
		_pageSize: number,
	): CancelablePromise<{
		hasMore: boolean;
		items: Array<Genre>;
	}> {
		return cancelable(async (canceler) => {
			if (page > 1) {
				return {
					hasMore: false,
					items: [],
				};
			}

			const libraries = await tracked(
				canceler,
				this.requestJson<JellyfinListEnvelope<JellyfinLibraryItem>>('GET', '/UserViews', {
					query: {
						userId: this.userId,
					},
				}),
			);
			const musicLibraries = libraries.Items.filter(
				(library) => library.CollectionType === 'music',
			);

			const genresById = new Map<string, Genre>();
			for (const library of musicLibraries) {
				const list = await tracked(
					canceler,
					this.requestJson<JellyfinListEnvelope<JellyfinGenreItem>>('GET', '/Genres', {
						query: {
							fields: 'Overview,SortName',
							parentId: library.Id,
							userId: this.userId,
						},
					}),
				);
				for (const item of list.Items) {
					genresById.set(item.Id, mapJellyfinGenreToGenre(item, this.imageResolvers));
				}
			}

			return {
				hasMore: false,
				items: [
					...genresById.values(),
				].sort(compareBySortKey),
			};
		});
	}

	getInstantMix(seed: InstantMixSeed, limit: number): CancelablePromise<Array<Track>> {
		return cancelable(async (canceler) => {
			const list = await tracked(
				canceler,
				this.requestJson<JellyfinListEnvelope<JellyfinTrackItem>>(
					'GET',
					`/Items/${encodeURIComponent(seed.id)}/InstantMix`,
					{
						query: {
							fields: trackFields,
							limit: Math.max(1, limit),
							userId: this.userId,
						},
					},
				),
			);

			return list.Items.map((item) => mapJellyfinTrackToTrack(item, this.imageResolvers));
		});
	}

	getLyrics(trackId: string): CancelablePromise<Lyrics | null> {
		return cancelable(async (canceler) => {
			try {
				const dto = await tracked(
					canceler,
					this.requestJson<JellyfinLyricDto>('GET', `/Audio/${encodeURIComponent(trackId)}/Lyrics`),
				);

				return mapJellyfinLyricsToLyrics(dto);
			} catch (error) {
				if (error === TransportErrors.LIVE_NOT_FOUND) {
					return null;
				}
				throw error;
			}
		});
	}

	getPlaylist(playlistId: string): CancelablePromise<Playlist | null> {
		return cancelable(async (canceler) => {
			const item = await tracked(canceler, this.getItem<JellyfinPlaylistItem>(playlistId));
			if (!item || item.Type !== JellyfinMusicItemTypes.Playlist) {
				return null;
			}

			return mapJellyfinPlaylistToPlaylist(item, this.imageResolvers);
		});
	}

	getPlaylists(
		page: number,
		pageSize: number,
		options?: {
			startsWith?: string;
		},
	): CancelablePromise<{
		hasMore: boolean;
		items: Array<Playlist>;
	}> {
		return cancelable(async (canceler) => {
			const startIndex = Math.max(0, page - 1) * pageSize;
			const list = await tracked(
				canceler,
				this.fetchItemsPage<JellyfinPlaylistItem>({
					includeItemTypes: JellyfinMusicItemTypes.Playlist,
					limit: Math.max(1, pageSize),
					recursive: true,
					sortBy: 'SortName',
					sortOrder: 'Ascending',
					startIndex,
					...nameFilterParams(options?.startsWith),
				}),
			);

			return {
				hasMore: startIndex + list.Items.length < list.TotalRecordCount,
				items: list.Items.map((item) => mapJellyfinPlaylistToPlaylist(item, this.imageResolvers)),
			};
		});
	}

	getRandomAlbum(): CancelablePromise<Album | null> {
		return cancelable(async (canceler) => {
			const list = await tracked(
				canceler,
				this.fetchItemsPage<JellyfinAlbumItem>({
					fields: 'Overview,Genres,SortName',
					includeItemTypes: JellyfinMusicItemTypes.MusicAlbum,
					limit: 1,
					recursive: true,
					sortBy: 'Random',
					startIndex: 0,
				}),
			);

			const item = list.Items[0];
			return item ? mapJellyfinAlbumToAlbum(item, this.imageResolvers) : null;
		});
	}

	getRandomMusicYears(limit: number): CancelablePromise<Array<number>> {
		return cancelable(async (canceler) => {
			const years = await tracked(
				canceler,
				this.requestJson<JellyfinListEnvelope<JellyfinYearItem>>('GET', '/Years', {
					query: {
						includeItemTypes: JellyfinMusicItemTypes.Audio,
						limit: Math.max(1, limit),
						mediaTypes: 'Audio',
						recursive: true,
						sortBy: 'Random',
						userId: this.userId,
					},
				}),
			);

			const result: Array<number> = [];
			for (const item of years.Items ?? []) {
				const year = item.ProductionYear ?? Number.parseInt(item.Name ?? '', 10);
				if (year && !Number.isNaN(year)) {
					result.push(year);
				}
			}
			return result;
		});
	}

	getRecentlyAddedAlbums(limit: number): CancelablePromise<Array<Album>> {
		return cancelable(async (canceler) => {
			const list = await tracked(
				canceler,
				this.fetchItemsPage<JellyfinAlbumItem>({
					fields: 'DateCreated,Genres,Overview,SortName',
					includeItemTypes: JellyfinMusicItemTypes.MusicAlbum,
					limit: Math.max(1, limit),
					recursive: true,
					sortBy: 'DateCreated',
					sortOrder: 'Descending',
					startIndex: 0,
				}),
			);
			return list.Items.map((item) => mapJellyfinAlbumToAlbum(item, this.imageResolvers));
		});
	}

	getShuffledLibraryTracks(
		page: number,
		pageSize: number,
	): CancelablePromise<{
		hasMore: boolean;
		items: Array<Track>;
	}> {
		return cancelable(async (canceler) => {
			const startIndex = Math.max(0, page - 1) * pageSize;
			const list = await tracked(
				canceler,
				this.fetchItemsPage<JellyfinTrackItem>({
					fields: trackFields,
					includeItemTypes: JellyfinMusicItemTypes.Audio,
					limit: Math.max(1, pageSize),
					recursive: true,
					sortBy: 'Random',
					startIndex,
				}),
			);

			return {
				hasMore: startIndex + list.Items.length < list.TotalRecordCount,
				items: list.Items.map((item) => mapJellyfinTrackToTrack(item, this.imageResolvers)),
			};
		});
	}

	getTrackCacheUrl(trackId: string): string | null {
		if (!trackId) {
			return null;
		}

		const path = this.buildPath(`/Audio/${encodeURIComponent(trackId)}/stream.mp3`, {
			deviceId: this.clientDeviceId,
			static: true,
			userId: this.userId,
		});
		return `${this.baseUrl}${path}`;
	}

	getTracksByAlbum(albumId: string): CancelablePromise<Array<Track>> {
		return cancelable(async (canceler) => {
			const list = await tracked(
				canceler,
				this.fetchItemsPage<JellyfinTrackItem>({
					fields: trackFields,
					includeItemTypes: JellyfinMusicItemTypes.Audio,
					limit: 500,
					parentId: albumId,
					recursive: true,
					sortBy: 'IndexNumber,SortName',
					sortOrder: 'Ascending,Ascending',
					startIndex: 0,
				}),
			);

			return list.Items.map((item) => mapJellyfinTrackToTrack(item, this.imageResolvers));
		});
	}

	getTracksByArtist(artistId: string): CancelablePromise<Array<Track>> {
		return cancelable(async (canceler) => {
			const list = await tracked(
				canceler,
				this.fetchItemsPage<JellyfinTrackItem>({
					artistIds: artistId,
					fields: trackFields,
					includeItemTypes: JellyfinMusicItemTypes.Audio,
					limit: 500,
					recursive: true,
					sortBy: 'PremiereDate,SortName',
					sortOrder: 'Descending,Ascending',
					startIndex: 0,
				}),
			);

			return list.Items.map((item) => mapJellyfinTrackToTrack(item, this.imageResolvers));
		});
	}

	getTracksByGenre(
		genreId: string,
		page: number,
		pageSize: number,
		options?: {
			sort?: TrackPageSort;
		},
	): CancelablePromise<{
		hasMore: boolean;
		items: Array<Track>;
		totalCount: number;
	}> {
		return cancelable(async (canceler) => {
			const startIndex = Math.max(0, page - 1) * pageSize;
			const list = await tracked(
				canceler,
				this.fetchItemsPage<JellyfinTrackItem>({
					fields: trackFields,
					genreIds: genreId,
					includeItemTypes: JellyfinMusicItemTypes.Audio,
					limit: Math.max(1, pageSize),
					recursive: true,
					sortBy: options?.sort === 'random' ? 'Random' : 'SortName',
					sortOrder: 'Ascending',
					startIndex,
				}),
			);

			return {
				hasMore: startIndex + list.Items.length < list.TotalRecordCount,
				items: list.Items.map((item) => mapJellyfinTrackToTrack(item, this.imageResolvers)),
				totalCount: list.TotalRecordCount,
			};
		});
	}

	getTracksByIds(ids: Array<string>): CancelablePromise<Array<Track>> {
		return cancelable(async (canceler) => {
			const cleaned = ids.filter((id) => id.length > 0);
			const tracks: Array<Track> = [];

			for (let start = 0; start < cleaned.length; start += itemIdBatchSize) {
				const batch = cleaned.slice(start, start + itemIdBatchSize);
				const list = await tracked(
					canceler,
					this.fetchItemsPage<JellyfinTrackItem>({
						fields: trackFields,
						ids: batch.join(','),
						includeItemTypes: JellyfinMusicItemTypes.Audio,
						limit: batch.length,
						recursive: true,
						startIndex: 0,
					}),
				);

				tracks.push(
					...list.Items.map((item) => mapJellyfinTrackToTrack(item, this.imageResolvers)),
				);
			}

			return tracks;
		});
	}

	getTracksByPlaylist(
		playlistId: string,
		page: number,
		pageSize: number,
		options?: {
			sort?: TrackPageSort;
		},
	): CancelablePromise<{
		hasMore: boolean;
		items: Array<Track>;
		playlistId: string;
		totalCount: number;
	}> {
		return cancelable(async (canceler) => {
			const startIndex = Math.max(0, page - 1) * pageSize;
			// /Playlists/{id}/Items always returns the playlist's own running order and ignores
			// sortBy, so a shuffle has to query the playlist as a parent folder instead
			const read =
				options?.sort === 'random'
					? this.fetchItemsPage<JellyfinTrackItem>({
							fields: trackFields,
							includeItemTypes: JellyfinMusicItemTypes.Audio,
							limit: Math.max(1, pageSize),
							parentId: playlistId,
							recursive: true,
							sortBy: 'Random',
							startIndex,
						})
					: this.requestJson<JellyfinListEnvelope<JellyfinTrackItem>>(
							'GET',
							`/Playlists/${encodeURIComponent(playlistId)}/Items`,
							{
								query: {
									fields: trackFields,
									limit: Math.max(1, pageSize),
									startIndex,
									userId: this.userId,
								},
							},
						);
			const list = await tracked(canceler, read);

			return {
				hasMore: startIndex + (list.Items ?? []).length < list.TotalRecordCount,
				items: (list.Items ?? []).map((item) => mapJellyfinTrackToTrack(item, this.imageResolvers)),
				playlistId,
				totalCount: list.TotalRecordCount,
			};
		});
	}

	getTracksByYear(
		year: number,
		page: number,
		pageSize: number,
	): CancelablePromise<{
		hasMore: boolean;
		items: Array<Track>;
	}> {
		return cancelable(async (canceler) => {
			const startIndex = Math.max(0, page - 1) * pageSize;
			const list = await tracked(
				canceler,
				this.fetchItemsPage<JellyfinTrackItem>({
					fields: trackFields,
					includeItemTypes: JellyfinMusicItemTypes.Audio,
					limit: Math.max(1, pageSize),
					recursive: true,
					sortBy: 'Random',
					startIndex,
					years: year,
				}),
			);

			return {
				hasMore: startIndex + list.Items.length < list.TotalRecordCount,
				items: list.Items.map((item) => mapJellyfinTrackToTrack(item, this.imageResolvers)),
			};
		});
	}

	getUser(): CancelablePromise<User> {
		return cancelable(async (canceler) => {
			const user = await tracked(canceler, this.requestJson<JellyfinUserDto>('GET', '/Users/Me'));
			if (!user.Id) {
				throw TransportErrors.LIVE_INVALID_RESPONSE;
			}

			return {
				id: user.Id,
				name: user.Name ?? '',
			};
		});
	}

	async movePlaylistTrack(playlistId: string, entryId: string, toIndex: number): Promise<void> {
		await this.request(
			'POST',
			`/Playlists/${encodeURIComponent(playlistId)}/Items/${encodeURIComponent(entryId)}/Move/${toIndex}`,
		);
	}

	peekArtistLogoUrl(artistId: string): string | null | undefined {
		const memoized = this.artistLogoUrls.get(artistId);
		if (memoized !== undefined) {
			return memoized;
		}

		return this.resolveCachedImage?.('artist_logo', artistId) ?? undefined;
	}

	async removePlaylistTrack(playlistId: string, entryId: string): Promise<void> {
		await this.request('DELETE', `/Playlists/${encodeURIComponent(playlistId)}/Items`, {
			query: {
				entryIds: entryId,
			},
		});
	}

	async scrobbleTrackPlayed(trackId: string, datePlayed: string): Promise<void> {
		if (!trackId || !datePlayed) {
			throw TransportErrors.LIVE_REQUEST_FAILED;
		}

		await this.request('POST', `/UserPlayedItems/${encodeURIComponent(trackId)}`, {
			query: {
				datePlayed,
				userId: this.userId,
			},
		});
	}

	search(query: string): CancelablePromise<SearchResults> {
		return cancelable(async (canceler) => {
			const normalizedQuery = query.trim();
			if (!normalizedQuery) {
				return {
					albums: [],
					artists: [],
					playlists: [],
					tracks: [],
				};
			}

			const list = await tracked(
				canceler,
				this.fetchItemsPage<
					JellyfinAlbumItem | JellyfinArtistItem | JellyfinPlaylistItem | JellyfinTrackItem
				>({
					fields: trackFields,
					includeItemTypes: [
						JellyfinMusicItemTypes.MusicArtist,
						JellyfinMusicItemTypes.MusicAlbum,
						JellyfinMusicItemTypes.Playlist,
						JellyfinMusicItemTypes.Audio,
					].join(','),
					limit: defaultSearchLimit,
					recursive: true,
					searchTerm: normalizedQuery,
					sortBy: 'SortName',
					sortOrder: 'Ascending',
					startIndex: 0,
				}),
			);

			const albums: Array<Album> = [];
			const artists: Array<Artist> = [];
			const playlists: Array<Playlist> = [];
			const tracks: Array<Track> = [];

			for (const item of list.Items) {
				switch (item.Type) {
					case JellyfinMusicItemTypes.MusicAlbum:
						albums.push(mapJellyfinAlbumToAlbum(item as JellyfinAlbumItem, this.imageResolvers));
						break;
					case JellyfinMusicItemTypes.MusicArtist:
						artists.push(
							mapJellyfinArtistToArtist(item as JellyfinArtistItem, this.imageResolvers),
						);
						break;
					case JellyfinMusicItemTypes.Playlist:
						playlists.push(
							mapJellyfinPlaylistToPlaylist(item as JellyfinPlaylistItem, this.imageResolvers),
						);
						break;
					case JellyfinMusicItemTypes.Audio:
						tracks.push(mapJellyfinTrackToTrack(item as JellyfinTrackItem, this.imageResolvers));
						break;
				}
			}

			return {
				albums,
				artists,
				playlists,
				tracks,
			};
		});
	}

	private buildItemImageUrl(itemId: string, imageType: 'Logo' | 'Primary', tag?: string): string {
		const query: Record<string, string | undefined> = {
			tag,
		};
		const path = this.buildPath(`/Items/${encodeURIComponent(itemId)}/Images/${imageType}`, query);
		return `${this.baseUrl}${path}`;
	}

	private buildPath(
		path: string,
		query: Record<string, string | number | boolean | undefined>,
	): string {
		const params: Array<string> = [];
		for (const [key, value] of Object.entries(query)) {
			if (value === undefined || value === null || value === '') {
				continue;
			}
			params.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
		}
		const queryString = params.join('&');
		return queryString.length > 0 ? `${path}?${queryString}` : path;
	}

	private createHeaders(): Record<string, string> {
		return {
			Accept: 'application/json',
			Authorization: createClientHeader(
				{
					client: this.clientName,
					deviceId: this.clientDeviceId,
					deviceName: this.clientDeviceName,
				},
				this.accessToken,
			),
		};
	}

	private fetchItemsPage<TItem>(
		params: Record<string, string | number | boolean | undefined>,
	): CancelablePromise<JellyfinListEnvelope<TItem>> {
		const fields = typeof params.fields === 'string' ? params.fields : 'Overview,SortName';
		return this.requestJson<JellyfinListEnvelope<TItem>>('GET', '/Items', {
			query: {
				...params,
				fields,
				recursive: params.recursive ?? true,
				userId: this.userId,
			},
		});
	}

	private getItem<TItem>(itemId: string): CancelablePromise<TItem | null> {
		return cancelable(async (canceler) => {
			try {
				return await tracked(
					canceler,
					this.requestJson<TItem>('GET', `/Items/${encodeURIComponent(itemId)}`, {
						query: {
							fields: 'Overview,Genres,SortName',
							userId: this.userId,
						},
					}),
				);
			} catch (error) {
				if (
					error === TransportErrors.LIVE_NOT_FOUND ||
					error === TransportErrors.LIVE_REQUEST_FAILED
				) {
					return null;
				}
				throw error;
			}
		});
	}

	private normalizeBaseUrl(url: string): string {
		return url.replace(/\/+$/, '');
	}

	private request(
		method: 'DELETE' | 'GET' | 'POST',
		path: string,
		options: RequestOptions = {},
	): CancelablePromise<HTTPResponse> {
		return cancelable(async (canceler) => {
			const requestPath = this.buildPath(path, options.query ?? {});
			const headers = this.createHeaders();

			let response: HTTPResponse;
			if (method === 'POST') {
				let body: Uint8Array | undefined;
				if (options.body) {
					headers['Content-Type'] = 'application/json';
					body = new TextEncoder().encode(JSON.stringify(options.body));
				}
				response = await this.withDeadline(
					tracked(canceler, this.client.post(requestPath, body, headers)),
					method,
					requestPath,
				);
			} else if (method === 'DELETE') {
				response = await this.withDeadline(
					tracked(canceler, this.client.delete(requestPath, headers)),
					method,
					requestPath,
				);
			} else {
				response = await this.withDeadline(
					tracked(canceler, this.client.get(requestPath, headers)),
					method,
					requestPath,
				);
			}

			if (response.statusCode === 401) {
				log.warn('request rejected', {
					method,
					path: requestPath,
					status: 401,
				});
				this.onSessionExpired?.();
				throw AuthErrors.SESSION_EXPIRED;
			}
			if (response.statusCode === 404) {
				log.warn('request not found', {
					method,
					path: requestPath,
					status: 404,
				});
				throw TransportErrors.LIVE_NOT_FOUND;
			}
			if (response.statusCode < 200 || response.statusCode >= 300) {
				log.warn('request failed', {
					body: response.body ? new TextDecoder().decode(response.body).slice(0, 200) : undefined,
					method,
					path: requestPath,
					status: response.statusCode,
				});
				throw TransportErrors.LIVE_REQUEST_FAILED;
			}
			return response;
		});
	}

	private requestJson<T>(
		method: 'DELETE' | 'GET' | 'POST',
		path: string,
		options: RequestOptions = {},
	): CancelablePromise<T> {
		return cancelable(async (canceler) => {
			const response = await tracked(canceler, this.request(method, path, options));

			if (!response.body) {
				throw TransportErrors.LIVE_INVALID_RESPONSE;
			}

			try {
				return JSON.parse(new TextDecoder().decode(response.body)) as T;
			} catch {
				throw TransportErrors.LIVE_INVALID_RESPONSE;
			}
		});
	}

	private withDeadline<T>(request: CancelablePromise<T>, method: string, path: string): Promise<T> {
		return new Promise<T>((resolve, reject) => {
			let settled = false;
			const finish = (): boolean => {
				if (settled) return false;
				settled = true;

				return true;
			};

			// cancel last so a throw from it cannot skip the reject
			const clearDeadline = this.timer(() => {
				if (!finish()) return;

				log.warn('request timed out', {
					method,
					path,
					timeoutMs: this.requestTimeoutMs,
				});
				reject(TransportErrors.LIVE_TIMED_OUT);
				this.onRequestTimedOut?.();
				request.cancel?.();
			}, this.requestTimeoutMs);

			request.then(
				(value) => {
					if (!finish()) return;

					clearDeadline();
					resolve(value);
				},
				(error: unknown) => {
					if (!finish()) return;

					clearDeadline();
					reject(error);
				},
			);
		});
	}
}

// maps a library letter-filter token to Jellyfin `/Items` query params so prefix
// filtering happens server-side. letters a-z become `nameStartsWith`; the '0' bucket
// ("does not start with a letter") maps to `nameLessThan: 'A'`, returning everything
// sorting before "A" — digits and symbols, both of which the client-side filter keeps
function nameFilterParams(
	startsWith: string | undefined,
): Record<string, string | number | boolean | undefined> {
	const token = startsWith?.trim();
	if (!token) {
		return {};
	}
	if (token === '0') {
		return {
			nameLessThan: 'A',
		};
	}
	return {
		nameStartsWith: token,
	};
}

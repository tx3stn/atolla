import type { Album } from 'atolla_core/src/models/Album';
import type { Artist } from 'atolla_core/src/models/Artist';
import type { Genre } from 'atolla_core/src/models/Genre';
import type { Playlist } from 'atolla_core/src/models/Playlist';
import { type Track, trackAndAlbumArtistIds } from 'atolla_core/src/models/Track';
import type { ImageCategory } from 'atolla_core/src/services/ImageCache';
import { extractImageTag, imageCacheKey } from 'atolla_core/src/services/ImageSource';

export type DownloadState = 'not_downloaded' | 'downloading' | 'downloaded' | 'partial';

export type DownloadRequestKind = 'album' | 'artist' | 'genre' | 'playlist';

export interface DownloadedTrackEntry {
	albumIds: Array<string>;
	attempts: number;
	complete: boolean;
	failed: boolean;
	genreIds: Array<string>;
	playlistIds: Array<string>;
	requiredImageKeys: Array<string>;
	streamUrl: string;
	track: Track;
}

interface ImageReq {
	category: ImageCategory;
	// addresses the cache entry; the url is only the fetch source
	id: string | null | undefined;
	url: string | null | undefined;
}

export interface DownloadedImageEntry {
	attempts: number;
	category: ImageCategory;
	complete: boolean;
	// exhausted retries count as done so the item can still complete
	exhausted: boolean;
	// addresses the cache entry. the ledger itself stays keyed by url so existing downloads keep
	// their persisted requiredImageKeys
	id: string;
	url: string;
}

export interface DownloadedAlbumEntry {
	album: Album;
	artistLogoUrl: string | null;
	trackIds: Array<string>;
}

export interface DownloadedPlaylistEntry {
	playlist: Playlist;
	trackArtistLogoUrls: Record<string, string | null>;
	trackIds: Array<string>;
}

export interface DownloadedArtistEntry {
	albumIds: Array<string>;
	artist: Artist;
}

export interface DownloadedGenreEntry {
	genre: Genre;
	trackArtistLogoUrls: Record<string, string | null>;
	trackIds: Array<string>;
}

// current server state for entities that are already downloaded. only artwork urls are read, so
// a partial dto is safe; a url left unset means "no change"
export interface ArtworkRefresh {
	albums?: ReadonlyArray<Album>;
	artists?: ReadonlyArray<Artist>;
	genres?: ReadonlyArray<Genre>;
	playlists?: ReadonlyArray<Playlist>;
}

export interface CreditedArtistBackfill {
	albums: ReadonlyArray<Album>;
	artists: ReadonlyArray<Artist>;
}

export interface CollectionTrackDownload {
	artistLogoUrl: string | null;
	streamUrl: string;
	track: Track;
}

export interface AddTracksToPlaylistParams {
	albums?: Array<Album>;
	artists?: Array<Artist>;
	playlist: Playlist;
	resolvedGenres?: Array<Genre>;
	tracks: Array<CollectionTrackDownload>;
}

export interface DownloadServiceStore {
	fetchString(key: string): Promise<string>;
	storeString(key: string, value: string): Promise<void>;
}

export interface DownloadServiceOptions {
	cacheImage?: (id: string, url: string, category: ImageCategory) => Promise<void>;
	cacheTrack: (trackId: string, url: string) => Promise<void>;
	canDownload?: () => boolean;
	getTotalDownloadedSizeBytes?: () => number;
	getTrackPlaybackUrl: (trackId: string) => string;
	onTrackDownloaded?: (trackId: string) => void;
	removeTrack: (trackId: string) => Promise<void> | void;
	removeTracks?: (trackIds: Array<string>) => Promise<void> | void;
	store: DownloadServiceStore;
}

const KEY_ALBUMS = 'dl_albums';
const KEY_ALBUM_METADATA = 'dl_album_metadata';
const KEY_GENRES = 'dl_genres';
const KEY_PLAYLISTS = 'dl_playlists';
const KEY_ARTISTS = 'dl_artists';
const KEY_TRACKS = 'dl_tracks';
const KEY_IMAGES = 'dl_images';

// the tag is the server's "this artwork changed" signal, and it is what the native cache keys its
// invalidation on, so compare on it rather than the whole url: the rest can differ (a different
// host, say) without the image having changed. an entry with no url yet always counts as changed
function artworkReplaced(
	next: string | null | undefined,
	current: string | null | undefined,
): boolean {
	const nextUrl = next?.trim();
	if (!nextUrl) return false;
	if (!current) return true;

	const nextTag = extractImageTag(nextUrl);
	const currentTag = extractImageTag(current);
	if (nextTag == null || currentTag == null) return nextUrl !== current;
	return nextTag !== currentTag;
}

function sameTrack(a: Track, b: Track): boolean {
	const keys = new Set([
		...Object.keys(a),
		...Object.keys(b),
	]) as Set<keyof Track>;
	return [
		...keys,
	].every((key) => JSON.stringify(a[key]) === JSON.stringify(b[key]));
}

function sameAlbumArtists(a: Album, b: Album): boolean {
	return (
		JSON.stringify(a.artistIds) === JSON.stringify(b.artistIds) &&
		JSON.stringify(a.artistNames) === JSON.stringify(b.artistNames)
	);
}

const MAX_CONCURRENT_DOWNLOADS = 3;
// images are cheap (often already cached), so allow more in flight than tracks
const MAX_CONCURRENT_IMAGE_DOWNLOADS = 8;
const IMAGE_MAX_ATTEMPTS = 3;
const TRACK_MAX_ATTEMPTS = 3;

export class DownloadService {
	private albums: Record<string, DownloadedAlbumEntry> = {};
	// every album we hold tracks from, whether or not the album itself was downloaded, so
	// offline browsing has the same album data the server would give us
	private albumMetadata: Record<string, Album> = {};
	private genres: Record<string, DownloadedGenreEntry> = {};
	private playlists: Record<string, DownloadedPlaylistEntry> = {};
	private artists: Record<string, DownloadedArtistEntry> = {};
	private tracks: Record<string, DownloadedTrackEntry> = {};
	private images: Record<string, DownloadedImageEntry> = {};

	private isLoaded = false;
	private loadChain: Promise<void> = Promise.resolve();

	private queue: Array<{
		trackId: string;
		streamUrl: string;
	}> = [];
	private activeCount = 0;
	private readonly activeTrackIds = new Set<string>();
	private imageQueue: Array<string> = [];
	private activeImageCount = 0;
	private readonly activeImageKeys = new Set<string>();
	private operationChain: Promise<void> = Promise.resolve();
	private readonly pendingRequests = new Set<string>();

	private readonly dirtyPersistKeys = new Set<string>();
	private persistFlushScheduled = false;
	private persistNotifyPending = false;
	private persistFlushChain: Promise<void> = Promise.resolve();

	private offlineDataInvalidations = 0;
	private readonly subscribers = new Set<() => void>();
	private readonly store: DownloadServiceStore;
	private readonly cacheTrackFn: DownloadServiceOptions['cacheTrack'];
	private readonly cacheImageFn: DownloadServiceOptions['cacheImage'];
	private readonly getTrackPlaybackUrlFn: DownloadServiceOptions['getTrackPlaybackUrl'];
	private readonly getTotalDownloadedSizeBytesFn: DownloadServiceOptions['getTotalDownloadedSizeBytes'];
	private readonly onTrackDownloadedFn: DownloadServiceOptions['onTrackDownloaded'];
	private readonly removeTrackFn: DownloadServiceOptions['removeTrack'];
	private readonly removeTracksFn: DownloadServiceOptions['removeTracks'];
	private readonly canDownloadFn: () => boolean;

	constructor(options: DownloadServiceOptions) {
		this.store = options.store;
		this.cacheTrackFn = options.cacheTrack;
		this.cacheImageFn = options.cacheImage;
		this.getTrackPlaybackUrlFn = options.getTrackPlaybackUrl;
		this.getTotalDownloadedSizeBytesFn = options.getTotalDownloadedSizeBytes;
		this.onTrackDownloadedFn = options.onTrackDownloaded;
		this.removeTrackFn = options.removeTrack;
		this.removeTracksFn = options.removeTracks;
		this.canDownloadFn = options.canDownload ?? (() => true);
	}

	private enqueueOperation(operation: () => Promise<void>): void {
		this.operationChain = this.operationChain.then(operation, operation);
	}

	private enqueueRemoval(label: string, remove: () => Promise<boolean>): void {
		this.enqueueOperation(async () => {
			let removed = false;
			try {
				await this.ensureLoaded();
				removed = await remove();
				if (!removed) {
					return;
				}
				this.offlineDataInvalidations += 1;
				this.pruneOrphanImages();
				this.pruneOrphanAlbumMetadata();
				this.pruneOrphanArtists();
				await this.persistAll();
			} catch (err) {
				console.warn(`[downloads] failed to remove ${label}`, err);
			} finally {
				if (removed) this.notify();
			}
		});
	}

	private async removeEntry(
		collection: Record<
			string,
			{
				trackIds: Array<string>;
			}
		>,
		id: string,
		reference: {
			albumId?: string;
			genreId?: string;
			playlistId?: string;
		},
		onRemoved?: () => void,
	): Promise<boolean> {
		const entry = collection[id];
		if (!entry) return false;

		delete collection[id];
		onRemoved?.();

		for (const trackId of entry.trackIds) {
			await this.dereferenceTrack(
				trackId,
				reference.albumId ?? null,
				reference.genreId ?? null,
				reference.playlistId ?? null,
			);
		}
		return true;
	}

	onAppReady(): void {
		this.enqueueOperation(async () => {
			try {
				await this.ensureLoaded();
				// re-enqueue tracks that didn't finish downloading. failed tracks are terminal
				for (const entry of Object.values(this.tracks)) {
					if (!entry.complete && !entry.failed) {
						this.enqueueTrack(entry.track.id, entry.streamUrl);
					}
				}
				// retry images not yet cached that still have retries left
				for (const [key, image] of Object.entries(this.images)) {
					if (!image.complete && !image.exhausted) {
						this.enqueueImage(key);
					}
				}
				this.drainQueue();
				this.drainImageQueue();
				this.notify();
			} catch (err) {
				console.warn('[downloads] failed to load on app ready', err);
			}
		});
	}

	subscribe(callback: () => void): () => void {
		this.subscribers.add(callback);
		return () => {
			this.subscribers.delete(callback);
		};
	}

	private notify(): void {
		for (const cb of this.subscribers) {
			cb();
		}
	}

	beginDownloadRequest(kind: DownloadRequestKind, id: string): void {
		const key = this.requestKey(kind, id);
		if (this.pendingRequests.has(key)) return;
		this.pendingRequests.add(key);
		this.notify();
	}

	cancelDownloadRequest(kind: DownloadRequestKind, id: string): void {
		if (!this.pendingRequests.delete(this.requestKey(kind, id))) return;
		this.notify();
	}

	private requestKey(kind: DownloadRequestKind, id: string): string {
		return `${kind}:${id}`;
	}

	private clearDownloadRequest(kind: DownloadRequestKind, id: string): void {
		this.pendingRequests.delete(this.requestKey(kind, id));
	}

	getAlbumDownloadState(albumId: string): DownloadState {
		if (this.pendingRequests.has(this.requestKey('album', albumId))) return 'downloading';
		const entry = this.albums[albumId];
		if (!entry) return 'not_downloaded';
		return this.aggregateTrackStates(entry.trackIds);
	}

	getPlaylistDownloadState(playlistId: string): DownloadState {
		if (this.pendingRequests.has(this.requestKey('playlist', playlistId))) return 'downloading';
		const entry = this.playlists[playlistId];
		if (!entry) return 'not_downloaded';
		return this.aggregateTrackStates(entry.trackIds);
	}

	getGenreDownloadState(genreId: string): DownloadState {
		if (this.pendingRequests.has(this.requestKey('genre', genreId))) return 'downloading';
		const entry = this.genres[genreId];
		if (!entry) return 'not_downloaded';
		return this.aggregateTrackStates(entry.trackIds);
	}

	getArtistDownloadState(artistId: string): DownloadState {
		if (this.pendingRequests.has(this.requestKey('artist', artistId))) return 'downloading';
		const entry = this.artists[artistId];
		if (!entry) return 'not_downloaded';
		// an artist with no tracked albums (e.g. registered via a playlist/genre) isn't
		// downloaded; guard against [].every() reporting it as fully downloaded
		if (entry.albumIds.length === 0) return 'not_downloaded';
		const albumStates = entry.albumIds.map((id) => this.getAlbumDownloadState(id));
		// an artist is only "downloaded" when every one of its albums is; a partial artist
		// (some albums downloaded by choice, or an album that failed) is just downloadable —
		// unlike an album, it never shows a failure state (the failure surfaces on the album)
		if (albumStates.some((s) => s === 'downloading')) return 'downloading';
		if (albumStates.every((s) => s === 'downloaded')) return 'downloaded';
		return 'not_downloaded';
	}

	getDownloadingCount(): number {
		return Object.values(this.tracks).filter((t) => !t.complete && !t.failed).length;
	}

	// downloaded when every track completed; partial when some completed and the rest failed;
	// downloading while any track is still pending. a settled set with zero completions is
	// treated as not_downloaded (all-failed artifacts are pruned, so this is only a fallback).
	private aggregateTrackStates(trackIds: Array<string>): DownloadState {
		// an artifact with no tracks is vacuously complete (e.g. a synced playlist we hold no
		// downloadable tracks for), matching the prior every()-based semantics
		if (trackIds.length === 0) return 'downloaded';
		let anyComplete = false;
		let anyPending = false;
		for (const id of trackIds) {
			const track = this.tracks[id];
			if (track?.complete) {
				anyComplete = true;
			} else if (track && !track.failed) {
				anyPending = true;
			}
			// a missing or failed track counts as settled-but-not-complete
		}
		if (anyPending) return 'downloading';
		if (!anyComplete) return 'not_downloaded';
		return trackIds.every((id) => this.tracks[id]?.complete === true) ? 'downloaded' : 'partial';
	}

	getDownloadedTrackCount(): number {
		return Object.values(this.tracks).filter((t) => t.complete).length;
	}

	getOfflineDataInvalidations(): number {
		return this.offlineDataInvalidations;
	}

	getTotalDownloadedSizeBytes(): number | null {
		return this.getTotalDownloadedSizeBytesFn?.() ?? null;
	}

	isTrackDownloaded(trackId: string): boolean {
		return this.tracks[trackId]?.complete === true;
	}

	getTrackPlaybackUrl(trackId: string): string {
		return this.getTrackPlaybackUrlFn(trackId);
	}

	getAllAlbums(): Array<DownloadedAlbumEntry> {
		return Object.values(this.albums);
	}

	getAllPlaylists(): Array<DownloadedPlaylistEntry> {
		return Object.values(this.playlists);
	}

	getAllGenres(): Array<DownloadedGenreEntry> {
		return Object.values(this.genres);
	}

	getAllArtists(): Array<DownloadedArtistEntry> {
		return Object.values(this.artists);
	}

	getAllTracks(): Array<DownloadedTrackEntry> {
		return Object.values(this.tracks);
	}

	getAlbum(albumId: string): DownloadedAlbumEntry | undefined {
		return this.albums[albumId];
	}

	getAlbumMetadata(albumId: string): Album | undefined {
		return this.albumMetadata[albumId];
	}

	getAllAlbumMetadata(): Array<Album> {
		return Object.values(this.albumMetadata);
	}

	getPlaylist(playlistId: string): DownloadedPlaylistEntry | undefined {
		return this.playlists[playlistId];
	}

	getGenre(genreId: string): DownloadedGenreEntry | undefined {
		return this.genres[genreId];
	}

	getArtist(artistId: string): DownloadedArtistEntry | undefined {
		return this.artists[artistId];
	}

	getTrack(trackId: string): DownloadedTrackEntry | undefined {
		return this.tracks[trackId];
	}

	downloadAlbum(params: {
		album: Album;
		tracks: Array<{
			track: Track;
			streamUrl: string;
		}>;
		artist?: Artist | null;
		artistLogoUrl: string | null;
		creditedArtists?: Array<Artist>;
		resolvedGenres?: Array<Genre>;
	}): void {
		const {
			album,
			artist,
			tracks,
			artistLogoUrl,
			creditedArtists = [],
			resolvedGenres = [],
		} = params;
		const artistImageUrl = artist?.imageUrl ?? null;
		const albumArtistIds = album.artistIds ?? [
			album.artistId,
		];
		const creditedArtistsById = new Map(
			creditedArtists.map((credited) => [
				credited.id,
				credited,
			]),
		);
		this.enqueueOperation(async () => {
			await this.ensureLoaded();

			this.upsertAlbumMetadata(album);
			// the album dto carries only its artist's id and name, so the sort key has to
			// come from the artist item the caller already read
			this.upsertArtistEntry({
				albumIds: [
					album.id,
				],
				artist: {
					id: album.artistId,
					imageUrl: artistImageUrl ?? undefined,
					logoUrl: artistLogoUrl ?? undefined,
					name: album.artistName,
					sortName: artist?.sortName,
				},
			});
			this.upsertCreditedArtists(creditedArtists, album.artistId, [
				album,
			]);

			this.albums[album.id] = {
				album,
				artistLogoUrl,
				trackIds: tracks.map((t) => t.track.id),
			};
			// album-level genres apply to every track; track-level genres stay per-track.
			// resolvedGenres (the union) only supplies resolved image urls
			const enrichGenres = this.genreEnricher(resolvedGenres);
			const albumGenres = enrichGenres(album.genres ?? []);
			for (const { track, streamUrl } of tracks) {
				const trackGenres = [
					...albumGenres,
					...enrichGenres(track.genres ?? []),
				];
				const trackLogoUrl = this.creditedLogoUrl(
					track.artistId,
					album.artistId,
					artistLogoUrl,
					creditedArtistsById,
				);
				this.addTrackRef(track, streamUrl, album.id, null, null, trackGenres, trackLogoUrl);
				this.addTrackImageRequirements(track.id, [
					...this.albumArtReqs(track.albumId, track.albumImageUrl),
					...this.albumArtReqs(album.id, album.imageUrl),
					...this.artistReqs(album.artistId, artistImageUrl, artistLogoUrl),
					...this.creditedArtistReqs(track, albumArtistIds, creditedArtistsById),
					...this.genreArtReqs(trackGenres),
				]);
			}
			this.clearDownloadRequest('album', album.id);
			await this.persistAll();

			for (const { track, streamUrl } of tracks) {
				if (!this.tracks[track.id]?.complete) {
					this.enqueueTrack(track.id, streamUrl);
				}
			}
			this.notify();
		});
	}

	downloadPlaylist(params: {
		albums?: Array<Album>;
		playlist: Playlist;
		artists?: Array<Artist>;
		tracks: Array<{
			track: Track;
			streamUrl: string;
			artistLogoUrl: string | null;
		}>;
		resolvedGenres?: Array<Genre>;
	}): void {
		const { albums = [], artists = [], playlist, tracks, resolvedGenres = [] } = params;
		this.enqueueOperation(async () => {
			await this.ensureLoaded();

			for (const album of albums) {
				this.upsertAlbumMetadata(album);
			}
			for (const artist of artists) {
				this.upsertArtistEntry({
					albumIds: [],
					artist,
				});
			}

			const trackArtistLogoUrls: Record<string, string | null> = {};
			for (const { track, artistLogoUrl } of tracks) {
				trackArtistLogoUrls[track.id] = artistLogoUrl;
			}
			this.playlists[playlist.id] = {
				playlist,
				trackArtistLogoUrls,
				trackIds: tracks.map((t) => t.track.id),
			};
			// every track in the playlist needs the playlist cover and all of the
			// playlist's artist images for offline browsing, so attach them to each
			const sharedReqs = [
				...this.playlistImageReqs(playlist.id, playlist.imageUrl),
				...artists.flatMap((artist) => this.artistReqs(artist.id, artist.imageUrl, artist.logoUrl)),
			];
			// resolvedGenres is the union of every track's genres (with image urls
			// resolved); use it only to enrich each track's own genres, never to assign
			// the whole playlist's genres to every track
			const enrichGenres = this.genreEnricher(resolvedGenres);
			for (const { artistLogoUrl, streamUrl, track } of tracks) {
				const trackGenres = enrichGenres(track.genres ?? []);
				this.addTrackRef(track, streamUrl, null, null, playlist.id, trackGenres, artistLogoUrl);
				this.addTrackImageRequirements(track.id, [
					...this.albumArtReqs(track.albumId, track.albumImageUrl),
					...this.albumArtReqs(track.albumId, this.albumMetadata[track.albumId ?? '']?.imageUrl),
					...this.artistReqs(track.artistId, null, artistLogoUrl),
					...this.genreArtReqs(trackGenres),
					...sharedReqs,
				]);
			}
			this.clearDownloadRequest('playlist', playlist.id);

			await this.persistAll();
			for (const { track, streamUrl } of tracks) {
				if (!this.tracks[track.id]?.complete) {
					this.enqueueTrack(track.id, streamUrl);
				}
			}
			this.notify();
		});
	}

	downloadGenre(params: {
		albums?: Array<Album>;
		genre: Genre;
		artists?: Array<Artist>;
		tracks: Array<{
			track: Track;
			streamUrl: string;
			artistLogoUrl: string | null;
		}>;
		resolvedGenres?: Array<Genre>;
	}): void {
		const { albums = [], artists = [], genre, tracks, resolvedGenres = [] } = params;
		this.enqueueOperation(async () => {
			await this.ensureLoaded();

			for (const album of albums) {
				this.upsertAlbumMetadata(album);
			}
			for (const artist of artists) {
				this.upsertArtistEntry({
					albumIds: [],
					artist,
				});
			}

			const trackArtistLogoUrls: Record<string, string | null> = {};
			for (const { track, artistLogoUrl } of tracks) {
				trackArtistLogoUrls[track.id] = artistLogoUrl;
			}

			this.genres[genre.id] = {
				genre,
				trackArtistLogoUrls,
				trackIds: tracks.map((t) => t.track.id),
			};
			// the genre artwork and all of the genre's artist images are required for
			// every track so the genre page renders offline
			const sharedReqs = [
				...this.genreArtReqs([
					genre,
				]),
				...artists.flatMap((artist) => this.artistReqs(artist.id, artist.imageUrl, artist.logoUrl)),
			];
			// each track belongs to the genre being downloaded plus its own genres; the
			// resolvedGenres union only enriches a track's own genres with image urls
			const enrichGenres = this.genreEnricher(resolvedGenres);
			for (const { artistLogoUrl, streamUrl, track } of tracks) {
				const trackGenres = [
					genre,
					...enrichGenres(track.genres ?? []),
				];
				this.addTrackRef(track, streamUrl, null, genre.id, null, trackGenres, artistLogoUrl);
				this.addTrackImageRequirements(track.id, [
					...this.albumArtReqs(track.albumId, track.albumImageUrl),
					...this.albumArtReqs(track.albumId, this.albumMetadata[track.albumId ?? '']?.imageUrl),
					...this.artistReqs(track.artistId, null, artistLogoUrl),
					...this.genreArtReqs(trackGenres),
					...sharedReqs,
				]);
			}
			this.clearDownloadRequest('genre', genre.id);
			await this.persistAll();

			for (const { track, streamUrl } of tracks) {
				if (!this.tracks[track.id]?.complete) {
					this.enqueueTrack(track.id, streamUrl);
				}
			}
			this.notify();
		});
	}

	downloadArtistAlbums(params: {
		artist: Artist;
		albumEntries: Array<{
			album: Album;
			tracks: Array<{
				track: Track;
				streamUrl: string;
			}>;
		}>;
		artistLogoUrl: string | null;
		creditedArtists?: Array<Artist>;
		resolvedGenres?: Array<Genre>;
	}): void {
		const {
			artist,
			albumEntries,
			artistLogoUrl,
			creditedArtists = [],
			resolvedGenres = [],
		} = params;
		const creditedArtistsById = new Map(
			creditedArtists.map((credited) => [
				credited.id,
				credited,
			]),
		);
		this.enqueueOperation(async () => {
			await this.ensureLoaded();

			this.upsertArtistEntry({
				albumIds: albumEntries.map((a) => a.album.id),
				artist,
			});
			this.upsertCreditedArtists(
				creditedArtists,
				artist.id,
				albumEntries.map(({ album }) => album),
			);
			for (const { album, tracks } of albumEntries) {
				const albumArtistIds = album.artistIds ?? [
					album.artistId,
				];
				const albumLogoUrl = this.creditedLogoUrl(
					album.artistId,
					artist.id,
					artistLogoUrl,
					creditedArtistsById,
				);
				this.upsertAlbumMetadata(album);
				this.albums[album.id] = {
					album,
					artistLogoUrl: albumLogoUrl,
					trackIds: tracks.map((t) => t.track.id),
				};
				const albumGenres = [
					...(album.genres ?? []),
					...resolvedGenres,
				];
				for (const { track, streamUrl } of tracks) {
					const trackLogoUrl = this.creditedLogoUrl(
						track.artistId,
						artist.id,
						artistLogoUrl,
						creditedArtistsById,
					);
					this.addTrackRef(track, streamUrl, album.id, null, null, albumGenres, trackLogoUrl);
					this.addTrackImageRequirements(track.id, [
						...this.albumArtReqs(track.albumId, track.albumImageUrl),
						...this.albumArtReqs(album.id, album.imageUrl),
						...this.artistReqs(artist.id, artist.imageUrl, artistLogoUrl),
						...this.creditedArtistReqs(track, albumArtistIds, creditedArtistsById),
						...this.genreArtReqs([
							...albumGenres,
							...(track.genres ?? []),
						]),
					]);
				}
			}
			this.clearDownloadRequest('artist', artist.id);
			await this.persistAll();

			for (const { tracks } of albumEntries) {
				for (const { track, streamUrl } of tracks) {
					if (!this.tracks[track.id]?.complete) {
						this.enqueueTrack(track.id, streamUrl);
					}
				}
			}
			this.notify();
		});
	}

	// additive sync: pull newly-added tracks into an already-downloaded playlist. never
	// removes tracks that dropped off the server (downloads stay a superset). no-op if
	// the playlist isn't downloaded, so it only ever tops up an existing download.
	addTracksToPlaylist(params: AddTracksToPlaylistParams): void {
		const { albums = [], artists = [], playlist, tracks, resolvedGenres = [] } = params;
		this.enqueueOperation(async () => {
			await this.ensureLoaded();
			const entry = this.playlists[playlist.id];
			if (!entry) return;

			for (const album of albums) {
				this.upsertAlbumMetadata(album);
			}
			for (const artist of artists) {
				this.upsertArtistEntry({
					albumIds: [],
					artist,
				});
			}

			entry.playlist = {
				...entry.playlist,
				...playlist,
				imageUrl: playlist.imageUrl ?? entry.playlist.imageUrl,
			};

			const existingIds = new Set(entry.trackIds);
			const newTracks = tracks.filter(({ track }) => !existingIds.has(track.id));
			if (newTracks.length === 0) {
				await this.persistAll();
				this.notify();
				return;
			}

			const sharedReqs = [
				...this.playlistImageReqs(playlist.id, playlist.imageUrl),
				...artists.flatMap((artist) => this.artistReqs(artist.id, artist.imageUrl, artist.logoUrl)),
			];
			const enrichGenres = this.genreEnricher(resolvedGenres);
			for (const { artistLogoUrl, streamUrl, track } of newTracks) {
				const trackGenres = enrichGenres(track.genres ?? []);
				this.addTrackRef(track, streamUrl, null, null, playlist.id, trackGenres, artistLogoUrl);
				this.addTrackImageRequirements(track.id, [
					...this.albumArtReqs(track.albumId, track.albumImageUrl),
					...this.albumArtReqs(track.albumId, this.albumMetadata[track.albumId ?? '']?.imageUrl),
					...this.artistReqs(track.artistId, null, artistLogoUrl),
					...this.genreArtReqs(trackGenres),
					...sharedReqs,
				]);
				// unlike genres, addTrackRef doesn't touch the playlist entry, so append here
				entry.trackArtistLogoUrls[track.id] = artistLogoUrl;
				entry.trackIds.push(track.id);
			}

			await this.persistAll();
			for (const { streamUrl, track } of newTracks) {
				if (!this.tracks[track.id]?.complete) {
					this.enqueueTrack(track.id, streamUrl);
				}
			}
			this.notify();
		});
	}

	backfillCreditedArtists(backfill: CreditedArtistBackfill): void {
		this.enqueueOperation(async () => {
			await this.ensureLoaded();

			let changed = false;
			for (const album of backfill.albums) {
				changed = this.backfillAlbumArtists(album) || changed;
			}
			for (const artist of backfill.artists) {
				if (this.artists[artist.id]) continue;

				this.upsertArtistEntry({
					albumIds: [],
					artist,
				});
				changed = true;
			}
			changed = this.listAlbumsOnAlbumArtists() || changed;
			changed = this.addCreditedArtistReqsToTracks() || changed;
			changed = this.pruneOrphanArtists() || changed;
			if (!changed) {
				return;
			}

			await this.persistAll();
			this.notify();
		});
	}

	// downloaded entries keep the artwork urls they were captured with, and offline reads those
	// directly. left alone they go stale, and the stale tag makes the native cache drop bytes a
	// later online browse had already refreshed. write the current url back so both agree
	refreshArtwork(refresh: ArtworkRefresh): void {
		const { albums = [], artists = [], genres = [], playlists = [] } = refresh;
		if (albums.length + artists.length + genres.length + playlists.length === 0) {
			return;
		}

		this.enqueueOperation(async () => {
			await this.ensureLoaded();

			// built once for the whole pass: an artist's tracks and albums would otherwise be found by
			// walking every track and album again for every artist, which is the bulk of the work
			const hasArtists = artists.length > 0;
			const trackIdsByArtist = hasArtists ? this.buildTrackIdsByArtist() : new Map();
			const albumsByArtist = hasArtists ? this.buildAlbumsByArtist() : new Map();

			let changed = false;
			for (const album of albums) changed = this.refreshAlbumArtwork(album) || changed;
			for (const artist of artists) {
				changed = this.refreshArtistArtwork(artist, trackIdsByArtist, albumsByArtist) || changed;
			}
			for (const genre of genres) changed = this.refreshGenreArtwork(genre) || changed;
			for (const playlist of playlists) changed = this.refreshPlaylistArtwork(playlist) || changed;
			if (!changed) {
				return;
			}

			await this.persistAll();
			this.notify();
		});
	}

	refreshTracks(tracks: ReadonlyArray<Track>): Promise<void> {
		this.enqueueOperation(async () => {
			await this.ensureLoaded();

			let changed = false;
			for (const fresh of tracks) {
				const entry = this.tracks[fresh.id];
				if (!entry) continue;

				const stored = entry.track;
				const refreshed: Track = {
					...fresh,
					albumId: stored.albumId,
					albumImageUrl: stored.albumImageUrl,
					audioFormat: stored.audioFormat,
					duration: stored.duration,
					playlistItemId: stored.playlistItemId,
				};
				if (sameTrack(refreshed, stored)) continue;

				if (refreshed.artistId !== stored.artistId) {
					this.clearTrackArtistLogos(refreshed.id);
				}

				this.moveTrackBetweenGenres(entry, refreshed.genres ?? []);
				entry.track = refreshed;
				changed = true;
			}
			if (!changed) return;

			await this.persistAll();
			this.notify();
		});
		return this.operationChain;
	}

	removeAlbumDownload(albumId: string): void {
		this.enqueueRemoval('album download', () =>
			this.removeEntry(
				this.albums,
				albumId,
				{
					albumId,
				},
				() => this.removeAlbumReferenceFromArtists(albumId),
			),
		);
	}

	registerSyncedPlaylist(playlist: Playlist, trackIds: ReadonlyArray<string>): void {
		this.enqueueOperation(async () => {
			await this.ensureLoaded();
			const knownTrackIds = trackIds.filter((id) => id !== '' && this.tracks[id] !== undefined);
			this.playlists[playlist.id] = {
				playlist,
				trackArtistLogoUrls: {},
				trackIds: knownTrackIds,
			};
			const imageReqs = this.playlistImageReqs(playlist.id, playlist.imageUrl);
			for (const trackId of knownTrackIds) {
				this.addTrackImageRequirements(trackId, imageReqs);
			}
			await this.persistAll();
			this.notify();
		});
	}

	removePlaylistDownload(playlistId: string): void {
		this.enqueueRemoval('playlist download', () =>
			this.removeEntry(this.playlists, playlistId, {
				playlistId,
			}),
		);
	}

	removeGenreDownload(genreId: string): void {
		this.enqueueRemoval('genre download', () =>
			this.removeEntry(this.genres, genreId, {
				genreId,
			}),
		);
	}

	removeArtistDownload(artistId: string): void {
		this.enqueueRemoval('artist download', async () => {
			const artistEntry = this.artists[artistId];
			if (!artistEntry) return false;
			delete this.artists[artistId];
			for (const albumId of artistEntry.albumIds) {
				await this.removeEntry(
					this.albums,
					albumId,
					{
						albumId,
					},
					() => this.removeAlbumReferenceFromArtists(albumId),
				);
			}
			return true;
		});
	}

	removeAllDownloads(): void {
		this.enqueueRemoval('all downloads', async () => {
			const trackIds = Object.keys(this.tracks);
			const hadDownloads =
				trackIds.length > 0 ||
				Object.keys(this.albums).length > 0 ||
				Object.keys(this.genres).length > 0 ||
				Object.keys(this.playlists).length > 0 ||
				Object.keys(this.artists).length > 0 ||
				Object.keys(this.images).length > 0;

			if (trackIds.length > 0) {
				if (this.removeTracksFn) {
					await this.removeTracksFn(trackIds);
				} else {
					for (const trackId of trackIds) {
						await this.removeTrackFn(trackId);
					}
				}
			}

			this.albums = {};
			this.albumMetadata = {};
			this.genres = {};
			this.playlists = {};
			this.artists = {};
			this.tracks = {};
			this.images = {};
			this.queue = [];
			this.imageQueue = [];

			return hadDownloads;
		});
	}

	private addCreditedArtistReqsToTracks(): boolean {
		const recordedArtistsById = new Map(
			Object.values(this.artists).map((artistEntry) => [
				artistEntry.artist.id,
				artistEntry.artist,
			]),
		);
		let changed = false;
		for (const trackEntry of Object.values(this.tracks)) {
			const albumArtistIds = trackEntry.albumIds.flatMap((albumId) => {
				const album = this.albums[albumId]?.album;
				if (!album) return [];

				return (
					album.artistIds ?? [
						album.artistId,
					]
				);
			});
			const requiredBefore = trackEntry.requiredImageKeys.length;
			this.addTrackImageRequirements(
				trackEntry.track.id,
				this.creditedArtistReqs(trackEntry.track, albumArtistIds, recordedArtistsById),
			);
			changed = trackEntry.requiredImageKeys.length !== requiredBefore || changed;
		}
		return changed;
	}

	private addTrackRef(
		track: Track,
		streamUrl: string,
		albumId: string | null,
		genreId: string | null,
		playlistId: string | null,
		genreRefs?: Array<Genre>,
		artistLogoUrl?: string | null,
	): void {
		const normalizedGenres: Array<Genre> = this.normalizeGenres([
			...(genreRefs ?? []),
			...(track.genres ?? []),
		]);
		if (genreId) {
			const existingGenre = this.genres[genreId]?.genre;
			normalizedGenres.push(
				existingGenre ?? {
					id: genreId,
					name: this.genres[genreId]?.genre.name ?? genreId,
				},
			);
		}

		const explicitGenreIds: Array<string> = genreId
			? [
					genreId,
				]
			: [];
		const existing = this.tracks[track.id];
		if (existing) {
			// an explicit (re)download request clears a prior failure so the track retries
			existing.failed = false;
			existing.attempts = 0;
			if (albumId && !existing.albumIds.includes(albumId)) {
				existing.albumIds.push(albumId);
			}
			for (const explicitGenreId of explicitGenreIds) {
				if (!existing.genreIds.includes(explicitGenreId)) {
					existing.genreIds.push(explicitGenreId);
				}
			}
			if (playlistId && !existing.playlistIds.includes(playlistId)) {
				existing.playlistIds.push(playlistId);
			}
		} else {
			this.tracks[track.id] = {
				albumIds: albumId
					? [
							albumId,
						]
					: [],
				attempts: 0,
				complete: false,
				failed: false,
				genreIds: explicitGenreIds,
				playlistIds: playlistId
					? [
							playlistId,
						]
					: [],
				requiredImageKeys: [],
				streamUrl,
				track,
			};
		}

		for (const genre of normalizedGenres) {
			this.upsertGenreTrackReference(genre, track.id, artistLogoUrl ?? null);
		}
	}

	private backfillAlbumArtists(album: Album): boolean {
		let changed = false;
		const albumEntry = this.albums[album.id];
		if (albumEntry && !sameAlbumArtists(albumEntry.album, album)) {
			albumEntry.album = {
				...albumEntry.album,
				artistIds: album.artistIds,
				artistNames: album.artistNames,
			};
			changed = true;
		}

		const metadata = this.albumMetadata[album.id];
		if (metadata && !sameAlbumArtists(metadata, album)) {
			this.albumMetadata[album.id] = {
				...metadata,
				artistIds: album.artistIds,
				artistNames: album.artistNames,
			};
			changed = true;
		}
		return changed;
	}

	private async dereferenceTrack(
		trackId: string,
		albumId: string | null,
		genreId: string | null,
		playlistId: string | null,
	): Promise<void> {
		const entry = this.tracks[trackId];
		if (!entry) return;
		if (albumId) {
			entry.albumIds = entry.albumIds.filter((id) => id !== albumId);
		}
		if (genreId) {
			entry.genreIds = entry.genreIds.filter((id) => id !== genreId);
		}
		if (playlistId) {
			entry.playlistIds = entry.playlistIds.filter((id) => id !== playlistId);
		}

		if (
			entry.albumIds.length === 0 &&
			entry.genreIds.length === 0 &&
			entry.playlistIds.length === 0
		) {
			this.removeTrackFromAllGenres(trackId);
			delete this.tracks[trackId];
			this.queue = this.queue.filter((q) => q.trackId !== trackId);
			await this.removeTrackFn(trackId);
		}
	}

	// builds a function that enriches a track's own genres with resolved image urls
	// (and other fields) from the resolution pool, keyed by id. the track's genre
	// membership is preserved exactly; no genres are added or removed
	private genreEnricher(resolved: Array<Genre>): (genres: Array<Genre>) => Array<Genre> {
		const byId = new Map(
			resolved.map((g) => [
				g.id,
				g,
			]),
		);
		return (genres) =>
			genres.map((g) => ({
				...byId.get(g.id),
				...g,
				imageUrl: g.imageUrl ?? byId.get(g.id)?.imageUrl,
			}));
	}

	private normalizeGenres(genres: Array<Genre>): Array<Genre> {
		const byId = new Map<string, Genre>();

		for (const genre of genres) {
			const genreId = genre?.id?.trim();
			const genreName = genre?.name?.trim();
			if (!genreId || !genreName) {
				continue;
			}

			const existing = byId.get(genreId);
			if (!existing) {
				byId.set(genreId, {
					id: genreId,
					imageUrl: genre.imageUrl,
					name: genreName,
					trackCount: genre.trackCount,
				});
				continue;
			}

			byId.set(genreId, {
				...existing,
				imageUrl: existing.imageUrl ?? genre.imageUrl,
				name: existing.name || genreName,
				trackCount: existing.trackCount ?? genre.trackCount,
			});
		}

		return [
			...byId.values(),
		];
	}

	private upsertGenreTrackReference(
		genre: Genre,
		trackId: string,
		artistLogoUrl: string | null,
	): void {
		const existing = this.genres[genre.id];
		if (!existing) {
			this.genres[genre.id] = {
				genre: {
					...genre,
				},
				trackArtistLogoUrls: {
					[trackId]: artistLogoUrl,
				},
				trackIds: [
					trackId,
				],
			};
			return;
		}

		existing.genre = {
			...existing.genre,
			imageUrl: existing.genre.imageUrl ?? genre.imageUrl,
			name: existing.genre.name || genre.name,
			trackCount: existing.genre.trackCount ?? genre.trackCount,
		};

		if (!existing.trackIds.includes(trackId)) {
			existing.trackIds.push(trackId);
		}

		const existingLogo = existing.trackArtistLogoUrls[trackId];
		if (existingLogo == null && artistLogoUrl != null) {
			existing.trackArtistLogoUrls[trackId] = artistLogoUrl;
		}
	}

	private moveTrackBetweenGenres(entry: DownloadedTrackEntry, genres: Array<Genre>): void {
		const trackId = entry.track.id;
		const before = new Set((entry.track.genres ?? []).map((genre) => genre.id));
		const after = new Set(genres.map((genre) => genre.id));
		const artistLogoUrl =
			Object.values(this.genres).find((genre) => genre.trackArtistLogoUrls[trackId] != null)
				?.trackArtistLogoUrls[trackId] ?? null;

		for (const genreId of before) {
			if (!after.has(genreId) && !entry.genreIds.includes(genreId)) {
				this.removeTrackFromGenre(genreId, trackId);
			}
		}
		for (const genre of this.normalizeGenres(genres)) {
			if (!before.has(genre.id)) {
				this.upsertGenreTrackReference(genre, trackId, artistLogoUrl);
			}
		}
	}

	private removeTrackFromAllGenres(trackId: string): void {
		for (const genreId of Object.keys(this.genres)) {
			this.removeTrackFromGenre(genreId, trackId);
		}
	}

	private removeTrackFromGenre(genreId: string, trackId: string): void {
		const genreEntry = this.genres[genreId];
		if (!genreEntry?.trackIds.includes(trackId)) {
			return;
		}

		genreEntry.trackIds = genreEntry.trackIds.filter((id) => id !== trackId);
		delete genreEntry.trackArtistLogoUrls[trackId];

		if (genreEntry.trackIds.length === 0) {
			delete this.genres[genreId];
		}
	}

	private enqueueTrack(trackId: string, streamUrl: string): void {
		if (this.tracks[trackId]?.failed) return;
		if (this.queue.some((q) => q.trackId === trackId) || this.activeTrackIds.has(trackId)) return;
		this.queue.push({
			streamUrl,
			trackId,
		});
		this.drainQueue();
	}

	private albumArtReqs(
		id: string | null | undefined,
		url: string | null | undefined,
	): Array<ImageReq> {
		// full `album_art` is required: the on-device blurred backdrop is generated
		// from the cached original, so it must never be missing offline
		return [
			{
				category: 'album_art',
				id,
				url,
			},
			{
				category: 'album_art_thumb',
				id,
				url,
			},
		];
	}

	private artistReqs(
		artistId: string | null | undefined,
		imageUrl: string | null | undefined,
		logoUrl: string | null | undefined,
	): Array<ImageReq> {
		return [
			{
				category: 'artist_image',
				id: artistId,
				url: imageUrl,
			},
			{
				category: 'artist_image_thumb',
				id: artistId,
				url: imageUrl,
			},
			{
				category: 'artist_logo',
				id: artistId,
				url: logoUrl,
			},
		];
	}

	private clearTrackArtistLogos(trackId: string): void {
		for (const entry of [
			...Object.values(this.playlists),
			...Object.values(this.genres),
		]) {
			if (trackId in entry.trackArtistLogoUrls) {
				entry.trackArtistLogoUrls[trackId] = null;
			}
		}
	}

	private creditedArtistReqs(
		track: Track,
		albumArtistIds: ReadonlyArray<string>,
		creditedArtistsById: ReadonlyMap<string, Artist>,
	): Array<ImageReq> {
		const artistIds = new Set([
			...trackAndAlbumArtistIds(track),
			...albumArtistIds,
		]);
		return Array.from(artistIds).flatMap((artistId) => {
			const credited = creditedArtistsById.get(artistId);
			return credited ? this.artistReqs(credited.id, credited.imageUrl, credited.logoUrl) : [];
		});
	}

	private creditedLogoUrl(
		artistId: string | undefined,
		knownArtistId: string,
		knownLogoUrl: string | null,
		creditedArtistsById: ReadonlyMap<string, Artist>,
	): string | null {
		if (artistId === knownArtistId) {
			return knownLogoUrl;
		}

		return creditedArtistsById.get(artistId ?? '')?.logoUrl ?? null;
	}

	private playlistImageReqs(
		id: string | null | undefined,
		url: string | null | undefined,
	): Array<ImageReq> {
		return [
			{
				category: 'playlist_image',
				id,
				url,
			},
			{
				category: 'playlist_image_thumb',
				id,
				url,
			},
		];
	}

	private genreArtReqs(genres: Array<Genre>): Array<ImageReq> {
		return genres.map((genre) => ({
			category: 'genre_art' as const,
			id: genre.id,
			url: genre.imageUrl,
		}));
	}

	// register the images a track needs to display fully offline, dedup them
	// into the tracked image set, and enqueue any that still need caching. no-op
	// when no image cache bridge is available (e.g. platforms without one)
	private addTrackImageRequirements(trackId: string, reqs: Array<ImageReq>): void {
		if (!this.cacheImageFn) {
			return;
		}
		const entry = this.tracks[trackId];
		if (!entry) return;

		for (const { category, id, url } of reqs) {
			const trimmed = typeof url === 'string' ? url.trim() : '';
			if (trimmed.length === 0) continue;

			const key = imageCacheKey(trimmed, category);
			if (!this.images[key]) {
				this.images[key] = {
					attempts: 0,
					category,
					complete: false,
					exhausted: false,
					id: typeof id === 'string' && id.length > 0 ? id : trimmed,
					url: trimmed,
				};
			}
			if (!entry.requiredImageKeys.includes(key)) {
				entry.requiredImageKeys.push(key);
			}
			const image = this.images[key];
			if (!image.complete && !image.exhausted) {
				this.enqueueImage(key);
			}
		}
	}

	private upsertAlbumMetadata(album: Album): void {
		if (!album.id) {
			return;
		}

		const existing = this.albumMetadata[album.id];
		if (!existing) {
			this.albumMetadata[album.id] = {
				...album,
			};
			return;
		}

		this.albumMetadata[album.id] = {
			...existing,
			...album,
			genres: album.genres?.length ? album.genres : existing.genres,
			imageUrl: album.imageUrl ?? existing.imageUrl,
			name: album.name || existing.name,
		};
	}

	private refreshAlbumArtwork(album: Album): boolean {
		const entry = this.albums[album.id];
		if (!entry || !artworkReplaced(album.imageUrl, entry.album.imageUrl)) {
			return false;
		}

		const previousUrl = entry.album.imageUrl;
		const imageUrl = album.imageUrl;
		entry.album = {
			...entry.album,
			imageUrl,
		};
		const metadata = this.albumMetadata[album.id];
		if (metadata) {
			this.albumMetadata[album.id] = {
				...metadata,
				imageUrl,
			};
		}

		this.replaceImageRequirements(
			entry.trackIds,
			this.albumArtReqs(album.id, previousUrl),
			this.albumArtReqs(album.id, imageUrl),
		);
		return true;
	}

	private buildTrackIdsByArtist(): Map<string, Array<string>> {
		const byArtist = new Map<string, Set<string>>();
		const addTrack = (artistId: string, trackId: string): void => {
			const trackIds = byArtist.get(artistId) ?? new Set<string>();
			trackIds.add(trackId);
			byArtist.set(artistId, trackIds);
		};

		for (const entry of Object.values(this.tracks)) {
			for (const artistId of trackAndAlbumArtistIds(entry.track)) {
				addTrack(artistId, entry.track.id);
			}
		}
		for (const albumEntry of Object.values(this.albums)) {
			const albumArtistIds = albumEntry.album.artistIds ?? [
				albumEntry.album.artistId,
			];
			for (const artistId of albumArtistIds) {
				if (!artistId) continue;

				for (const trackId of albumEntry.trackIds) {
					addTrack(artistId, trackId);
				}
			}
		}

		return new Map(
			Array.from(byArtist, ([artistId, trackIds]) => [
				artistId,
				Array.from(trackIds),
			]),
		);
	}

	private buildAlbumsByArtist(): Map<string, Array<DownloadedAlbumEntry>> {
		const byArtist = new Map<string, Array<DownloadedAlbumEntry>>();
		for (const entry of Object.values(this.albums)) {
			const artistId = entry.album.artistId;
			if (!artistId) continue;

			const existing = byArtist.get(artistId);
			if (existing) {
				existing.push(entry);
			} else {
				byArtist.set(artistId, [
					entry,
				]);
			}
		}
		return byArtist;
	}

	private refreshArtistArtwork(
		artist: Artist,
		trackIdsByArtist: Map<string, Array<string>>,
		albumsByArtist: Map<string, Array<DownloadedAlbumEntry>>,
	): boolean {
		const entry = this.artists[artist.id];
		if (!entry) {
			return false;
		}

		const imageReplaced = artworkReplaced(artist.imageUrl, entry.artist.imageUrl);
		const logoReplaced = artworkReplaced(artist.logoUrl, entry.artist.logoUrl);
		if (!imageReplaced && !logoReplaced) {
			return false;
		}

		const previousImageUrl = entry.artist.imageUrl;
		const previousLogoUrl = entry.artist.logoUrl;
		const imageUrl = imageReplaced ? artist.imageUrl : previousImageUrl;
		const logoUrl = logoReplaced ? artist.logoUrl : previousLogoUrl;
		entry.artist = {
			...entry.artist,
			imageUrl,
			logoUrl,
		};

		const trackIds = trackIdsByArtist.get(artist.id) ?? [];

		// peekArtistLogoUrl falls back to the logo on album and collection entries when the artist
		// has none, so they have to move together or offline can serve the old one
		if (logoReplaced) {
			for (const albumEntry of albumsByArtist.get(artist.id) ?? []) {
				albumEntry.artistLogoUrl = logoUrl ?? null;
			}
			for (const trackId of trackIds) {
				if (this.tracks[trackId]?.track.artistId !== artist.id) {
					continue;
				}
				for (const collection of Object.values(this.playlists)) {
					if (trackId in collection.trackArtistLogoUrls) {
						collection.trackArtistLogoUrls[trackId] = logoUrl ?? null;
					}
				}
				for (const collection of Object.values(this.genres)) {
					if (trackId in collection.trackArtistLogoUrls) {
						collection.trackArtistLogoUrls[trackId] = logoUrl ?? null;
					}
				}
			}
		}
		this.replaceImageRequirements(
			trackIds,
			this.artistReqs(artist.id, previousImageUrl, previousLogoUrl),
			this.artistReqs(artist.id, imageUrl, logoUrl),
		);
		return true;
	}

	private refreshGenreArtwork(genre: Genre): boolean {
		const entry = this.genres[genre.id];
		if (!entry || !artworkReplaced(genre.imageUrl, entry.genre.imageUrl)) {
			return false;
		}

		const previousGenre = entry.genre;
		entry.genre = {
			...entry.genre,
			imageUrl: genre.imageUrl,
		};
		this.replaceImageRequirements(
			entry.trackIds,
			this.genreArtReqs([
				previousGenre,
			]),
			this.genreArtReqs([
				entry.genre,
			]),
		);
		return true;
	}

	private refreshPlaylistArtwork(playlist: Playlist): boolean {
		const entry = this.playlists[playlist.id];
		if (!entry || !artworkReplaced(playlist.imageUrl, entry.playlist.imageUrl)) {
			return false;
		}

		const previousUrl = entry.playlist.imageUrl;
		entry.playlist = {
			...entry.playlist,
			imageUrl: playlist.imageUrl,
		};
		this.replaceImageRequirements(
			entry.trackIds,
			this.playlistImageReqs(playlist.id, previousUrl),
			this.playlistImageReqs(playlist.id, playlist.imageUrl),
		);
		return true;
	}

	// the ledger is keyed by url, so a replaced image leaves its predecessor behind as a required
	// key nothing will ever satisfy again. the previous reqs name it directly, so no scan is needed
	private replaceImageRequirements(
		trackIds: ReadonlyArray<string>,
		previousReqs: Array<ImageReq>,
		reqs: Array<ImageReq>,
	): void {
		for (const { category, url } of previousReqs) {
			const trimmedUrl = typeof url === 'string' ? url.trim() : '';
			if (trimmedUrl.length === 0) continue;

			const key = imageCacheKey(trimmedUrl, category);
			if (!this.images[key]) continue;

			delete this.images[key];
			for (const trackId of trackIds) {
				const requiredKeys = this.tracks[trackId]?.requiredImageKeys;
				const index = requiredKeys?.indexOf(key) ?? -1;
				if (requiredKeys && index !== -1) {
					requiredKeys.splice(index, 1);
				}
			}
		}

		for (const trackId of trackIds) {
			this.addTrackImageRequirements(trackId, reqs);
		}
	}

	private upsertArtistEntry(entry: DownloadedArtistEntry): void {
		const existing = this.artists[entry.artist.id];
		if (!existing) {
			this.artists[entry.artist.id] = {
				albumIds: [
					...entry.albumIds,
				],
				artist: {
					...entry.artist,
				},
			};
			return;
		}

		const mergedAlbumIds = Array.from(
			new Set([
				...existing.albumIds,
				...entry.albumIds,
			]),
		);
		this.artists[entry.artist.id] = {
			albumIds: mergedAlbumIds,
			artist: {
				...existing.artist,
				...entry.artist,
				imageUrl: existing.artist.imageUrl ?? entry.artist.imageUrl,
				logoUrl: existing.artist.logoUrl ?? entry.artist.logoUrl,
				name: existing.artist.name || entry.artist.name,
			},
		};
	}

	private upsertCreditedArtists(
		creditedArtists: ReadonlyArray<Artist>,
		downloadedArtistId: string,
		albums: ReadonlyArray<Album>,
	): void {
		for (const credited of creditedArtists) {
			if (credited.id === downloadedArtistId) {
				continue;
			}

			this.upsertArtistEntry({
				albumIds: albums
					.filter((album) =>
						(
							album.artistIds ?? [
								album.artistId,
							]
						).includes(credited.id),
					)
					.map((album) => album.id),
				artist: credited,
			});
		}
	}

	private listAlbumsOnAlbumArtists(): boolean {
		let changed = false;
		for (const albumEntry of Object.values(this.albums)) {
			const albumArtistIds = albumEntry.album.artistIds ?? [
				albumEntry.album.artistId,
			];
			for (const artistId of albumArtistIds) {
				const artistEntry = this.artists[artistId];
				if (artistEntry && !artistEntry.albumIds.includes(albumEntry.album.id)) {
					artistEntry.albumIds.push(albumEntry.album.id);
					changed = true;
				}
			}
		}

		for (const artistEntry of Object.values(this.artists)) {
			const albumIds = artistEntry.albumIds.filter((albumId) => {
				const album = this.albums[albumId]?.album;
				if (!album) return true;

				const albumArtistIds = album.artistIds ?? [
					album.artistId,
				];
				return albumArtistIds.includes(artistEntry.artist.id);
			});
			if (albumIds.length !== artistEntry.albumIds.length) {
				artistEntry.albumIds = albumIds;
				changed = true;
			}
		}
		return changed;
	}

	private removeAlbumReferenceFromArtists(albumId: string): void {
		for (const artistEntry of Object.values(this.artists)) {
			artistEntry.albumIds = artistEntry.albumIds.filter((id) => id !== albumId);
		}
	}

	private pruneOrphanAlbumMetadata(): void {
		const referenced = new Set<string>();
		for (const trackEntry of Object.values(this.tracks)) {
			if (trackEntry.track.albumId) {
				referenced.add(trackEntry.track.albumId);
			}
			for (const albumId of trackEntry.albumIds) {
				referenced.add(albumId);
			}
		}

		for (const albumId of Object.keys(this.albumMetadata)) {
			if (!referenced.has(albumId)) {
				delete this.albumMetadata[albumId];
			}
		}
	}

	private pruneOrphanArtists(): boolean {
		const trackArtistIds = new Set(
			Object.values(this.tracks).flatMap((trackEntry) => trackAndAlbumArtistIds(trackEntry.track)),
		);
		let pruned = false;
		for (const [artistId, artistEntry] of Object.entries(this.artists)) {
			if (artistEntry.albumIds.length === 0 && !trackArtistIds.has(artistId)) {
				delete this.artists[artistId];
				pruned = true;
			}
		}
		return pruned;
	}

	private enqueueImage(key: string): void {
		if (this.imageQueue.includes(key) || this.activeImageKeys.has(key)) return;
		const image = this.images[key];
		if (!image || image.complete || image.exhausted) return;
		this.imageQueue.push(key);
		this.drainImageQueue();
	}

	private drainImageQueue(): void {
		if (!this.canDownloadFn()) return;
		while (this.activeImageCount < MAX_CONCURRENT_IMAGE_DOWNLOADS && this.imageQueue.length > 0) {
			const key = this.imageQueue.shift();
			if (key == null) break;
			const image = this.images[key];
			if (!image || image.complete || image.exhausted || this.activeImageKeys.has(key)) continue;
			this.activeImageCount += 1;
			this.activeImageKeys.add(key);
			this.processImage(key).then(() => {
				this.activeImageCount -= 1;
				this.activeImageKeys.delete(key);
				// re-queue here (not from the catch) so a key is never in the queue
				// while still in flight
				const image = this.images[key];
				if (image && !image.complete && !image.exhausted) {
					this.enqueueImage(key);
				}
				this.drainImageQueue();
			});
		}
	}

	private async processImage(key: string): Promise<void> {
		const image = this.images[key];
		if (!image || image.complete || image.exhausted) return;

		try {
			if (!this.cacheImageFn) {
				// no image cache bridge, treat as best-effort done so nothing wedges
				this.markImageExhausted(key);
				return;
			}
			// the native cache only fetches when missing and reports cached either way,
			// so this resolves promptly for already-cached assets too
			await this.cacheImageFn(image.id, image.url, image.category);
			this.markImageDone(key);
		} catch {
			const current = this.images[key];
			if (!current) return;
			current.attempts += 1;
			if (current.attempts >= IMAGE_MAX_ATTEMPTS) {
				current.exhausted = true;
			}
			// otherwise the drain loop re-queues this key once it leaves the in-flight set
			this.markPersistDirty(KEY_IMAGES);
			this.schedulePersistFlush();
		}
	}

	private markImageDone(key: string): void {
		const image = this.images[key];
		if (!image) return;
		image.complete = true;
		this.markPersistDirty(KEY_IMAGES);
		this.schedulePersistFlush();
	}

	private markImageExhausted(key: string): void {
		const image = this.images[key];
		if (!image) return;
		image.exhausted = true;
		this.markPersistDirty(KEY_IMAGES);
		this.schedulePersistFlush();
	}

	private pruneOrphanImages(): void {
		const referenced = new Set<string>();
		for (const trackEntry of Object.values(this.tracks)) {
			for (const key of trackEntry.requiredImageKeys ?? []) {
				referenced.add(key);
			}
		}
		for (const key of Object.keys(this.images)) {
			if (!referenced.has(key)) {
				delete this.images[key];
			}
		}
		this.imageQueue = this.imageQueue.filter((key) => referenced.has(key));
	}

	private drainQueue(): void {
		if (!this.canDownloadFn()) return;
		while (this.activeCount < MAX_CONCURRENT_DOWNLOADS && this.queue.length > 0) {
			const item = this.queue.shift();
			if (!item) break;
			this.activeCount += 1;
			this.activeTrackIds.add(item.trackId);
			this.downloadTrack(item).then(() => {
				this.activeCount -= 1;
				this.activeTrackIds.delete(item.trackId);
				// retry in-session while reachable; when offline the track parks (no hot-loop)
				// and resumes on the next reachability-up / onAppReady
				const entry = this.tracks[item.trackId];
				if (entry && !entry.complete && !entry.failed && this.canDownloadFn()) {
					this.enqueueTrack(item.trackId, item.streamUrl);
				}
				this.drainQueue();
			});
		}
	}

	private async downloadTrack(item: { trackId: string; streamUrl: string }): Promise<void> {
		const { trackId, streamUrl } = item;
		if (!this.tracks[trackId]) return;

		try {
			await this.cacheTrackFn(trackId, streamUrl);
			if (!this.tracks[trackId]) return; // removed while downloading

			const entry = this.tracks[trackId];
			if (entry) {
				entry.complete = true;
			}

			this.markPersistDirty(KEY_TRACKS);
			this.schedulePersistFlush();
			this.onTrackDownloadedFn?.(trackId);
		} catch {
			const entry = this.tracks[trackId];
			// only count the failure toward giving up when the device is really online; an
			// offline stretch leaves the track parked to retry when connectivity returns
			if (!entry || !this.canDownloadFn()) return;
			entry.attempts += 1;
			if (entry.attempts >= TRACK_MAX_ATTEMPTS) {
				entry.failed = true;
				this.pruneAllFailedArtifacts(trackId);
			}
			this.markPersistDirty(KEY_TRACKS);
			this.schedulePersistFlush();
		}
	}

	// when a track gives up, drop any album/playlist/genre whose tracks have all failed so it
	// stops looking downloaded — a partial artifact (some tracks still complete) is kept
	private pruneAllFailedArtifacts(trackId: string): void {
		const entry = this.tracks[trackId];
		if (!entry) return;
		for (const albumId of entry.albumIds) {
			if (this.isArtifactAllFailed(this.albums[albumId]?.trackIds)) {
				this.removeAlbumDownload(albumId);
			}
		}
		for (const playlistId of entry.playlistIds) {
			if (this.isArtifactAllFailed(this.playlists[playlistId]?.trackIds)) {
				this.removePlaylistDownload(playlistId);
			}
		}
		for (const [genreId, genreEntry] of Object.entries(this.genres)) {
			if (genreEntry.trackIds.includes(trackId) && this.isArtifactAllFailed(genreEntry.trackIds)) {
				this.removeGenreDownload(genreId);
			}
		}
	}

	private isArtifactAllFailed(trackIds: Array<string> | undefined): boolean {
		if (!trackIds || trackIds.length === 0) return false;
		for (const id of trackIds) {
			const track = this.tracks[id];
			if (track?.complete) return false;
			if (track && !track.failed) return false; // still pending — not settled yet
		}
		return true;
	}

	ensureLoaded(): Promise<void> {
		if (this.isLoaded) return Promise.resolve();
		this.loadChain = this.loadChain.then(async () => {
			if (this.isLoaded) return;
			// the read accessors are synchronous, so every collection is published together: a
			// caller landing mid-load must never see one of them without the others
			const [albums, albumMetadata, genres, playlists, artists, tracks, images] = await Promise.all(
				[
					this.loadKey<Record<string, DownloadedAlbumEntry>>(KEY_ALBUMS, {}),
					this.loadKey<Record<string, Album>>(KEY_ALBUM_METADATA, {}),
					this.loadKey<Record<string, DownloadedGenreEntry>>(KEY_GENRES, {}),
					this.loadKey<Record<string, DownloadedPlaylistEntry>>(KEY_PLAYLISTS, {}),
					this.loadKey<Record<string, DownloadedArtistEntry>>(KEY_ARTISTS, {}),
					this.loadKey<Record<string, DownloadedTrackEntry>>(KEY_TRACKS, {}),
					this.loadKey<Record<string, DownloadedImageEntry>>(KEY_IMAGES, {}),
				],
			);
			for (const trackEntry of Object.values(tracks)) {
				if (!Array.isArray(trackEntry.genreIds)) {
					trackEntry.genreIds = [];
				}
				if (!Array.isArray(trackEntry.requiredImageKeys)) {
					trackEntry.requiredImageKeys = [];
				}
				if (typeof trackEntry.attempts !== 'number') {
					trackEntry.attempts = 0;
				}
				if (typeof trackEntry.failed !== 'boolean') {
					trackEntry.failed = false;
				}
			}
			this.albums = albums;
			this.albumMetadata = albumMetadata;
			this.genres = genres;
			this.playlists = playlists;
			this.artists = artists;
			this.tracks = tracks;
			this.images = images;
			this.isLoaded = true;
		});
		return this.loadChain;
	}

	private async loadKey<T>(key: string, fallback: T): Promise<T> {
		try {
			return JSON.parse(await this.store.fetchString(key)) as T;
		} catch {
			return fallback;
		}
	}

	private async flushPersist(): Promise<void> {
		const keys = new Set(this.dirtyPersistKeys);
		this.dirtyPersistKeys.clear();
		this.persistFlushScheduled = false;
		const shouldNotify = this.persistNotifyPending;
		this.persistNotifyPending = false;

		const targets = this.persistTargets().filter(([key]) => keys.has(key));
		this.persistFlushChain = this.persistFlushChain.then(async () => {
			await Promise.all(
				targets.map(([key, value]) => this.store.storeString(key, JSON.stringify(value))),
			);
		});
		await this.persistFlushChain;

		if (shouldNotify) this.notify();
	}

	private markPersistDirty(...keys: Array<string>): void {
		for (const key of keys) this.dirtyPersistKeys.add(key);
		this.persistNotifyPending = true;
	}

	private async persistAll(): Promise<void> {
		await Promise.all(
			this.persistTargets().map(([key, value]) =>
				this.store.storeString(key, JSON.stringify(value)),
			),
		);
	}

	private persistTargets(): Array<
		[
			string,
			unknown,
		]
	> {
		return [
			[
				KEY_ALBUMS,
				this.albums,
			],
			[
				KEY_ALBUM_METADATA,
				this.albumMetadata,
			],
			[
				KEY_GENRES,
				this.genres,
			],
			[
				KEY_PLAYLISTS,
				this.playlists,
			],
			[
				KEY_ARTISTS,
				this.artists,
			],
			[
				KEY_TRACKS,
				this.tracks,
			],
			[
				KEY_IMAGES,
				this.images,
			],
		];
	}

	private schedulePersistFlush(): void {
		if (this.persistFlushScheduled) return;
		this.persistFlushScheduled = true;
		setTimeout(() => {
			void this.flushPersist();
		}, 0);
	}
}

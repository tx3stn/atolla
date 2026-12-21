import type { Album } from 'atolla_core/src/models/Album';
import type { Artist } from 'atolla_core/src/models/Artist';
import type { Genre } from 'atolla_core/src/models/Genre';
import type { Playlist } from 'atolla_core/src/models/Playlist';
import { type Track, trackAndAlbumArtistIds } from 'atolla_core/src/models/Track';
import { getLogger } from 'atolla_core/src/services/Logger';
import type { Transport } from 'atolla_core/src/transports/Transport';
import { TRACK_PAGE_SIZE } from 'atolla_core/src/utils/Pagination';
import type {
	AddTracksToPlaylistParams,
	ArtworkRefresh,
	CreditedArtistBackfill,
} from './DownloadService';
import {
	type DownloadTrackResolverTransport,
	resolveDownloadTracks,
} from './DownloadTrackResolver';
import { readAllPages } from './TrackSource';

export interface DownloadSyncTarget {
	addTracksToPlaylist(params: AddTracksToPlaylistParams): void;
	backfillCreditedArtists(backfill: CreditedArtistBackfill): void;
	getAllAlbumMetadata(): Array<Album>;
	getAllAlbums(): Array<{
		album: Album;
	}>;
	getAllArtists(): Array<{
		artist: Artist;
	}>;
	getAllGenres(): Array<{
		genre: Genre;
	}>;
	getAllPlaylists(): Array<{
		playlist: Playlist;
		trackIds: ReadonlyArray<string>;
	}>;
	getAllTracks(): Array<{
		track: Track;
	}>;
	getDownloadingCount(): number;
	refreshArtwork(refresh: ArtworkRefresh): void;
	refreshTracks(tracks: ReadonlyArray<Track>): Promise<void>;
}

export interface DownloadSyncTransport extends DownloadTrackResolverTransport {
	getArtistsByIds: Transport['getArtistsByIds'];
	getGenre: Transport['getGenre'];
	getPlaylist: Transport['getPlaylist'];
	getTracksByIds: Transport['getTracksByIds'];
	getTracksByPlaylist: Transport['getTracksByPlaylist'];
}

export interface DownloadSyncDeps {
	downloadService: DownloadSyncTarget;
}

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function selectNewTracks(
	serverTracks: ReadonlyArray<Track>,
	snapshotIds: ReadonlyArray<string>,
): Array<Track> {
	const known = new Set(snapshotIds);
	const seen = new Set<string>();
	const result: Array<Track> = [];
	for (const track of serverTracks) {
		if (known.has(track.id) || seen.has(track.id)) continue;
		seen.add(track.id);
		result.push(track);
	}
	return result;
}

export class DownloadSyncService {
	private readonly deps: DownloadSyncDeps;
	private readonly log = getLogger('DownloadSyncService');
	private running: Promise<void> | null = null;

	constructor(deps: DownloadSyncDeps) {
		this.deps = deps;
	}

	syncAll(transport: DownloadSyncTransport): Promise<void> {
		if (this.running) {
			return this.running;
		}
		this.running = this.run(transport).finally(() => {
			this.running = null;
		});
		return this.running;
	}

	private async run(transport: DownloadSyncTransport): Promise<void> {
		const playlists = this.deps.downloadService.getAllPlaylists();

		// sequential and gentle on the server; the download queue provides the real
		// parallelism for the actual file downloads
		for (const entry of playlists) {
			try {
				await this.syncPlaylist(transport, entry.playlist, entry.trackIds);
			} catch (error) {
				this.log.warn('playlist sync failed', {
					id: entry.playlist.id,
					message: messageOf(error),
				});
			}
		}

		try {
			await this.refreshTracks(transport);
		} catch (error) {
			this.log.warn('track refresh failed', {
				message: messageOf(error),
			});
		}

		// artwork is background maintenance: it queues images onto the same queue an in-flight
		// download is already saturating, so let the download finish and pick this up next pass
		if (this.deps.downloadService.getDownloadingCount() > 0) {
			return;
		}

		let albums: Array<Album>;
		try {
			albums = await this.fetchDownloadedAlbums(transport);
		} catch (error) {
			this.log.warn('album fetch failed', {
				message: messageOf(error),
			});
			return;
		}

		try {
			await this.backfillCreditedArtists(transport, albums);
		} catch (error) {
			this.log.warn('credited artist backfill failed', {
				message: messageOf(error),
			});
		}

		try {
			await this.refreshArtwork(
				transport,
				albums,
				playlists.map((entry) => entry.playlist.id),
			);
		} catch (error) {
			this.log.warn('artwork refresh failed', {
				message: messageOf(error),
			});
		}
	}

	private async backfillCreditedArtists(
		transport: DownloadSyncTransport,
		albums: ReadonlyArray<Album>,
	): Promise<void> {
		const downloads = this.deps.downloadService;
		const recordedArtistIds = new Set(downloads.getAllArtists().map((entry) => entry.artist.id));
		const missingArtistIds = Array.from(
			new Set([
				...downloads.getAllTracks().flatMap((entry) => trackAndAlbumArtistIds(entry.track)),
				...albums.flatMap(
					(album) =>
						album.artistIds ?? [
							album.artistId,
						],
				),
			]),
		).filter((artistId) => artistId !== '' && !recordedArtistIds.has(artistId));
		const artists =
			missingArtistIds.length > 0 ? await transport.getArtistsByIds(missingArtistIds) : [];

		downloads.backfillCreditedArtists({
			albums,
			artists,
		});
	}

	private async fetchDownloadedAlbums(transport: DownloadSyncTransport): Promise<Array<Album>> {
		const downloads = this.deps.downloadService;
		const albumIds = Array.from(
			new Set([
				...downloads.getAllAlbums().map((entry) => entry.album.id),
				...downloads
					.getAllAlbumMetadata()
					.filter((album) => !album.artistIds)
					.map((album) => album.id),
			]),
		);
		return albumIds.length > 0 ? await transport.getAlbumsByIds(albumIds) : [];
	}

	// downloaded entries hold the artwork urls they were captured with, and offline reads them
	// directly, so replaced art never reaches a download and its stale tag makes the native cache
	// drop bytes a later online browse had refreshed. re-read the current urls and write them back
	private async refreshArtwork(
		transport: DownloadSyncTransport,
		albums: ReadonlyArray<Album>,
		playlistIds: ReadonlyArray<string>,
	): Promise<void> {
		const downloads = this.deps.downloadService;
		const albumCount = downloads.getAllAlbums().length;
		const artistIds = downloads.getAllArtists().map((entry) => entry.artist.id);
		const genreIds = downloads.getAllGenres().map((entry) => entry.genre.id);
		if (albumCount + artistIds.length + genreIds.length + playlistIds.length === 0) {
			return;
		}

		const artists = artistIds.length > 0 ? await transport.getArtistsByIds(artistIds) : [];

		// no by-ids endpoint for these two, but a download library holds few of each
		const genres = await this.resolveEach(genreIds, (id) => transport.getGenre(id), 'genre');
		const playlists = await this.resolveEach(
			playlistIds,
			(id) => transport.getPlaylist(id),
			'playlist',
		);

		downloads.refreshArtwork({
			albums,
			artists,
			genres,
			playlists,
		});
	}

	private async refreshTracks(transport: DownloadSyncTransport): Promise<void> {
		const downloads = this.deps.downloadService;
		const trackIds = downloads.getAllTracks().map((entry) => entry.track.id);
		const tracks = await transport.getTracksByIds(trackIds);
		await downloads.refreshTracks(tracks);
	}

	private async resolveEach<T>(
		ids: ReadonlyArray<string>,
		resolve: (id: string) => PromiseLike<T | null>,
		label: string,
	): Promise<Array<T>> {
		const resolved: Array<T> = [];
		for (const id of ids) {
			try {
				const item = await resolve(id);
				if (item) {
					resolved.push(item);
				}
			} catch (error) {
				this.log.warn(`${label} artwork refresh failed`, {
					id,
					message: messageOf(error),
				});
			}
		}
		return resolved;
	}

	private async syncPlaylist(
		transport: DownloadSyncTransport,
		playlist: Playlist,
		snapshotIds: ReadonlyArray<string>,
	): Promise<void> {
		const serverTracks = await readAllPages(
			(page, pageSize) => transport.getTracksByPlaylist(playlist.id, page, pageSize),
			TRACK_PAGE_SIZE,
		);
		const newTracks = selectNewTracks(serverTracks, snapshotIds);
		if (newTracks.length === 0) return;

		const { albums, artists, resolvedGenres, tracks } = await resolveDownloadTracks(
			transport,
			newTracks,
			{
				resolveMissingLogos: true,
			},
		);
		if (tracks.length === 0) return;
		this.deps.downloadService.addTracksToPlaylist({
			albums,
			artists,
			playlist,
			resolvedGenres,
			tracks,
		});
	}
}

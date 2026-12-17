import type { Album } from 'atolla_core/src/models/Album';
import type { Artist } from 'atolla_core/src/models/Artist';
import type { Genre } from 'atolla_core/src/models/Genre';
import type { Track } from 'atolla_core/src/models/Track';
import { getLogger } from 'atolla_core/src/services/Logger';
import type { Transport } from 'atolla_core/src/transports/Transport';
import { retryResolve } from 'atolla_core/src/utils/Async';
import { resolveGenreImageUrls } from 'atolla_core/src/utils/Genres';

const log = getLogger('DownloadTrackResolver');

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export interface ResolvedDownloadTrack {
	artistLogoUrl: string | null;
	streamUrl: string;
	track: Track;
}

export interface ResolvedDownloadInputs {
	albums: Array<Album>;
	artists: Array<Artist>;
	resolvedGenres: Array<Genre>;
	tracks: Array<ResolvedDownloadTrack>;
}

export interface DownloadTrackResolverTransport {
	getAlbumsByIds: Transport['getAlbumsByIds'];
	getArtist: Transport['getArtist'];
	getArtistLogoUrl: Transport['getArtistLogoUrl'];
	getGenres: Transport['getGenres'];
	getTrackCacheUrl: Transport['getTrackCacheUrl'];
}

export interface ResolveDownloadTracksOptions {
	existingLogos?: ReadonlyArray<string | null>;
	resolveMissingLogos?: boolean;
}

// turns a list of tracks into the inputs the DownloadService collection methods expect:
// a per-track {streamUrl, artistLogoUrl} plus the collection's resolved artists and
// genre image urls. shared by the playlist/genre download buttons and the sync service.
export async function resolveDownloadTracks(
	transport: DownloadTrackResolverTransport,
	tracks: ReadonlyArray<Track>,
	options: ResolveDownloadTracksOptions = {},
): Promise<ResolvedDownloadInputs> {
	const { existingLogos, resolveMissingLogos = false } = options;

	const resolvedTracks = (
		await Promise.all(
			tracks.map(async (track, index): Promise<ResolvedDownloadTrack | null> => {
				const streamUrl = transport.getTrackCacheUrl(track.id);
				if (!streamUrl) {
					return null;
				}

				const existingLogo = existingLogos?.[index] ?? null;
				if (existingLogo || !resolveMissingLogos || !track.artistId) {
					return {
						artistLogoUrl: existingLogo,
						streamUrl,
						track,
					};
				}

				try {
					const artistLogoUrl = await retryResolve(() =>
						transport.getArtistLogoUrl(track.artistId as string),
					);
					return {
						artistLogoUrl,
						streamUrl,
						track,
					};
				} catch (error) {
					log.warn('artist logo resolve failed', {
						artistId: track.artistId,
						message: messageOf(error),
					});
					return {
						artistLogoUrl: null,
						streamUrl,
						track,
					};
				}
			}),
		)
	).filter((entry): entry is ResolvedDownloadTrack => entry !== null);

	const uniqueArtistIds = Array.from(
		new Set(
			resolvedTracks
				.map(({ track }) => track.artistId)
				.filter((artistId): artistId is string => artistId != null && artistId.length > 0),
		),
	);
	const uniqueAlbumIds = Array.from(
		new Set(
			resolvedTracks
				.map(({ track }) => track.albumId)
				.filter((albumId): albumId is string => albumId != null && albumId.length > 0),
		),
	);
	const allGenres = resolvedTracks.flatMap(({ track }) => track.genres ?? []);

	const [albums, artistResults, resolvedGenres] = await Promise.all([
		uniqueAlbumIds.length > 0
			? retryResolve(() => transport.getAlbumsByIds(uniqueAlbumIds)).catch(
					(error: unknown): Array<Album> => {
						log.warn('album metadata resolve failed', {
							count: uniqueAlbumIds.length,
							message: messageOf(error),
						});
						return [];
					},
				)
			: Promise.resolve<Array<Album>>([]),
		Promise.all(
			uniqueArtistIds.map((artistId) =>
				retryResolve(() => transport.getArtist(artistId)).catch((error: unknown) => {
					log.warn('artist resolve failed', {
						artistId,
						message: messageOf(error),
					});
					return null;
				}),
			),
		),
		resolveGenreImageUrls(transport, allGenres),
	]);

	return {
		albums,
		artists: artistResults.filter((artist): artist is Artist => artist != null),
		resolvedGenres,
		tracks: resolvedTracks,
	};
}

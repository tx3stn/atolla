import type { Album } from 'atolla_core/src/models/Album';
import type { Artist } from 'atolla_core/src/models/Artist';
import type { Genre } from 'atolla_core/src/models/Genre';
import { type Track, trackAndAlbumArtistIds } from 'atolla_core/src/models/Track';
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
	getArtistLogoUrl: Transport['getArtistLogoUrl'];
	getArtistsByIds: Transport['getArtistsByIds'];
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

	const uniqueAlbumIds = Array.from(
		new Set(
			resolvedTracks
				.map(({ track }) => track.albumId)
				.filter((albumId): albumId is string => albumId != null && albumId.length > 0),
		),
	);
	const allGenres = resolvedTracks.flatMap(({ track }) => track.genres ?? []);

	const [albums, artists, resolvedGenres] = await Promise.all([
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
		resolveDownloadArtists(
			transport,
			resolvedTracks.flatMap(({ track }) => trackAndAlbumArtistIds(track)),
		),
		resolveGenreImageUrls(transport, allGenres),
	]);

	return {
		albums,
		artists,
		resolvedGenres,
		tracks: resolvedTracks,
	};
}

export async function resolveDownloadArtists(
	transport: Pick<DownloadTrackResolverTransport, 'getArtistsByIds'>,
	artistIds: ReadonlyArray<string>,
): Promise<Array<Artist>> {
	const uniqueArtistIds = Array.from(new Set(artistIds)).filter((artistId) => artistId !== '');

	if (uniqueArtistIds.length === 0) {
		return [];
	}

	try {
		return await retryResolve(() => transport.getArtistsByIds(uniqueArtistIds));
	} catch (error) {
		log.warn('artist resolve failed', {
			count: uniqueArtistIds.length,
			message: messageOf(error),
		});
		return [];
	}
}

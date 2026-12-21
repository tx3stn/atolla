import type { Album } from 'atolla_core/src/models/Album';
import type { Artist } from 'atolla_core/src/models/Artist';
import type { Genre } from 'atolla_core/src/models/Genre';
import type { Lyrics } from 'atolla_core/src/models/Lyrics';
import type { Playlist } from 'atolla_core/src/models/Playlist';
import type { MusicBrainzIds, Track } from 'atolla_core/src/models/Track';
import { compareBySortKey } from 'atolla_core/src/utils/SortKey';
import type {
	JellyfinAlbumItem,
	JellyfinArtistItem,
	JellyfinBaseItemDto,
	JellyfinGenreItem,
	JellyfinLyricDto,
	JellyfinLyricLine,
	JellyfinMediaSource,
	JellyfinNameIdReference,
	JellyfinPlaylistItem,
	JellyfinTrackItem,
} from '../models/Types';

const ticksPerSecond = 10_000_000;

const losslessCodecs = new Set([
	'flac',
	'alac',
	'wav',
	'aiff',
	'pcm',
]);

export function formatAudioQuality(mediaSources?: Array<JellyfinMediaSource>): string | undefined {
	const source = mediaSources?.[0];
	if (!source) return undefined;

	const audioStream = source.MediaStreams?.find((s) => s.Type === 'Audio');
	if (!audioStream) return undefined;

	const rawCodec = audioStream.Codec ?? source.Container ?? '';
	const codec = rawCodec.toLowerCase();
	if (!codec) return undefined;

	if (losslessCodecs.has(codec)) {
		const khz = audioStream.SampleRate ? audioStream.SampleRate / 1000 : null;
		const bits = audioStream.BitDepth;
		if (khz !== null && bits) {
			const khzStr = String(Math.round(khz));
			return `${codec} ${khzStr}/${bits}`;
		}

		return `${codec}`;
	}

	const bitrate = audioStream.BitRate ?? source.Bitrate;
	if (bitrate) {
		return `${codec} ${Math.round(bitrate / 1000)}`;
	}

	return `${codec}`;
}

export interface JellyfinImageResolvers {
	albumPrimaryImageUrl?: (albumId: string, imageTag?: string) => string | undefined;
	itemLogoImageUrl?: (itemId: string, imageTag?: string) => string | undefined;
	itemPrimaryImageUrl?: (itemId: string, imageTag?: string) => string | undefined;
}

export function runTimeTicksToSeconds(runTimeTicks?: number): number {
	if (!runTimeTicks || runTimeTicks <= 0) {
		return 0;
	}

	return Math.floor(runTimeTicks / ticksPerSecond);
}

export function resolvePrimaryArtist(
	item: Pick<JellyfinBaseItemDto, 'AlbumArtist' | 'AlbumArtists' | 'ArtistItems'>,
): JellyfinNameIdReference | null {
	const fromArtistItems = item.ArtistItems?.[0];
	if (fromArtistItems?.Id && fromArtistItems?.Name) {
		return fromArtistItems;
	}

	const fromAlbumArtists = item.AlbumArtists?.[0];
	if (fromAlbumArtists?.Id && fromAlbumArtists?.Name) {
		return fromAlbumArtists;
	}

	if (item.AlbumArtist && item.AlbumArtist.length > 0) {
		return {
			Id: '',
			Name: item.AlbumArtist,
		};
	}

	return null;
}

export function resolveAlbumArtist(
	item: Pick<JellyfinBaseItemDto, 'AlbumArtist' | 'AlbumArtists' | 'ArtistItems'>,
): JellyfinNameIdReference | null {
	const fromAlbumArtists = item.AlbumArtists?.[0];
	if (fromAlbumArtists?.Id && fromAlbumArtists?.Name) {
		return fromAlbumArtists;
	}

	const fromArtistItems = item.ArtistItems?.[0];
	if (fromArtistItems?.Id && fromArtistItems?.Name) {
		return fromArtistItems;
	}

	if (item.AlbumArtist && item.AlbumArtist.length > 0) {
		return {
			Id: '',
			Name: item.AlbumArtist,
		};
	}

	return null;
}

export function mapJellyfinArtistToArtist(
	item: JellyfinArtistItem,
	imageResolvers: JellyfinImageResolvers = {},
): Artist {
	const primaryTag = item.ImageTags?.Primary;
	const logoTag = item.ParentLogoImageTag ?? item.ImageTags?.Logo;
	const logoItemId = item.ParentLogoItemId ?? item.Id;

	return {
		bio: item.Overview,
		dateAdded: item.DateCreated,
		genres: mapGenreReferences(item),
		id: item.Id,
		imageUrl: imageResolvers.itemPrimaryImageUrl?.(item.Id, primaryTag),
		logoUrl: logoTag ? imageResolvers.itemLogoImageUrl?.(logoItemId, logoTag) : undefined,
		name: item.Name,
		sortName: item.SortName,
	};
}

export function mapJellyfinAlbumToAlbum(
	item: JellyfinAlbumItem,
	imageResolvers: JellyfinImageResolvers = {},
): Album {
	const primaryArtist = resolveAlbumArtist(item);
	const albumArtists = namedReferences(item.AlbumArtists);
	const primaryTag = item.ImageTags?.Primary;

	return {
		addedDate: item.DateCreated,
		artistId: primaryArtist?.Id ?? '',
		artistIds: albumArtists?.map((artist) => artist.Id),
		artistName: primaryArtist?.Name ?? '',
		artistNames: albumArtists?.map((artist) => artist.Name),
		bio: item.Overview,
		genres: mapGenreReferences(item),
		id: item.Id,
		imageUrl: imageResolvers.itemPrimaryImageUrl?.(item.Id, primaryTag),
		// name must never be null/undefined: it renders into a native <label> and
		// a null value crashes the render thread.
		name: item.Name || 'Unknown Album',
		releaseDate: item.PremiereDate,
		sortName: item.SortName,
	};
}

function mapGenreReferences(
	item: Pick<JellyfinBaseItemDto, 'GenreItems'>,
): Array<Genre> | undefined {
	const byId = new Map<string, Genre>();

	for (const genreItem of item.GenreItems ?? []) {
		const genreId = genreItem?.Id?.trim();
		const genreName = genreItem?.Name?.trim();
		if (!genreId || !genreName || byId.has(genreId)) {
			continue;
		}

		byId.set(genreId, {
			id: genreId,
			name: genreName,
		});
	}

	if (byId.size === 0) {
		return undefined;
	}

	return [
		...byId.values(),
	].sort(compareBySortKey);
}

function mapMusicBrainzIds(
	providerIds: JellyfinBaseItemDto['ProviderIds'],
): MusicBrainzIds | undefined {
	const ids: MusicBrainzIds = {
		artist: providerIds?.MusicBrainzArtist || undefined,
		recording: providerIds?.MusicBrainzRecording || undefined,
		release: providerIds?.MusicBrainzAlbum || undefined,
		releaseGroup: providerIds?.MusicBrainzReleaseGroup || undefined,
		track: providerIds?.MusicBrainzTrack || undefined,
	};
	return Object.values(ids).some(Boolean) ? ids : undefined;
}

function namedReferences(
	references: Array<JellyfinNameIdReference> | undefined,
): Array<JellyfinNameIdReference> | undefined {
	const named = (references ?? []).filter((reference) => reference.Id && reference.Name);
	return named.length > 0 ? named : undefined;
}

export function mapJellyfinTrackToTrack(
	item: JellyfinTrackItem,
	imageResolvers: JellyfinImageResolvers = {},
): Track {
	const primaryArtist = resolvePrimaryArtist(item);
	const artists = namedReferences(item.ArtistItems);
	const albumArtists = namedReferences(item.AlbumArtists);
	// treat a present-but-empty AlbumId as no album, so we don't build a malformed url
	const albumId = item.AlbumId || undefined;

	return {
		albumArtistIds: albumArtists?.map((artist) => artist.Id),
		albumId,
		albumImageUrl: albumId
			? imageResolvers.albumPrimaryImageUrl?.(albumId, item.AlbumPrimaryImageTag)
			: undefined,
		albumName: item.Album,
		artistId: primaryArtist?.Id || undefined,
		artistIds: artists?.map((artist) => artist.Id),
		artistName: primaryArtist?.Name,
		artistNames: artists?.map((artist) => artist.Name),
		audioFormat: formatAudioQuality(item.MediaSources),
		discNumber: item.ParentIndexNumber,
		duration: runTimeTicksToSeconds(item.RunTimeTicks),
		genres: mapGenreReferences(item),
		hasLyrics: item.HasLyrics,
		id: item.Id,
		lastPlayedAt: item.UserData?.LastPlayedDate,
		musicBrainz: mapMusicBrainzIds(item.ProviderIds),
		name: item.Name,
		playCount: item.UserData?.PlayCount,
		playlistItemId: item.PlaylistItemId,
		productionYear: item.ProductionYear,
		releaseDate: item.PremiereDate,
		sortName: item.SortName,
		trackNumber: item.IndexNumber,
	};
}

export function mapJellyfinLyricsToLyrics(dto: JellyfinLyricDto): Lyrics | null {
	const lines = trimBlankEdges(dto.Lyrics ?? []);
	if (lines.length === 0) {
		return null;
	}

	const synced = dto.Metadata?.IsSynced ?? lines.every((line) => line.Start != null);

	return {
		lines: lines.map((line) => {
			const text = (line.Text ?? '').trim();
			if (!synced || line.Start == null) {
				return {
					text,
				};
			}

			return {
				startSeconds: Math.max(0, line.Start / ticksPerSecond),
				text,
			};
		}),
		synced,
	};
}

function trimBlankEdges(lines: Array<JellyfinLyricLine>): Array<JellyfinLyricLine> {
	let start = 0;
	let end = lines.length;
	while (start < end && (lines[start].Text ?? '').trim() === '') {
		start += 1;
	}
	while (end > start && (lines[end - 1].Text ?? '').trim() === '') {
		end -= 1;
	}

	return lines.slice(start, end);
}

export function mapJellyfinPlaylistToPlaylist(
	item: JellyfinPlaylistItem,
	imageResolvers: JellyfinImageResolvers = {},
): Playlist {
	const primaryTag = item.ImageTags?.Primary;

	return {
		dateAdded: item.DateCreated,
		id: item.Id,
		imageUrl: imageResolvers.itemPrimaryImageUrl?.(item.Id, primaryTag),
		name: item.Name,
		sortName: item.SortName,
	};
}

export function mapJellyfinGenreToGenre(
	item: JellyfinGenreItem,
	imageResolvers: JellyfinImageResolvers = {},
): Genre {
	const primaryTag = item.ImageTags?.Primary;

	return {
		id: item.Id,
		imageUrl: imageResolvers.itemPrimaryImageUrl?.(item.Id, primaryTag),
		name: item.Name,
		sortName: item.SortName,
		trackCount: item.RecursiveItemCount ?? item.ChildCount,
	};
}

export interface JellyfinMediaStream {
	BitDepth?: number;
	BitRate?: number;
	Codec?: string;
	SampleRate?: number;
	Type?: string;
}

export interface JellyfinMediaSource {
	Bitrate?: number;
	Container?: string;
	MediaStreams?: Array<JellyfinMediaStream>;
}

export const JellyfinMusicItemTypes = {
	Audio: 'Audio',
	MusicAlbum: 'MusicAlbum',
	MusicArtist: 'MusicArtist',
	MusicGenre: 'MusicGenre',
	Playlist: 'Playlist',
} as const;

export type JellyfinMusicItemType =
	(typeof JellyfinMusicItemTypes)[keyof typeof JellyfinMusicItemTypes];

export interface JellyfinNameIdReference {
	Id: string;
	Name: string;
}

export interface JellyfinUserData {
	LastPlayedDate?: string;
	PlayCount?: number;
}

export interface JellyfinBaseItemIdentity {
	Id: string;
	Name: string;
	Type: JellyfinMusicItemType;
}

export interface JellyfinBaseItemDto extends JellyfinBaseItemIdentity {
	Album?: string;
	AlbumArtist?: string;
	AlbumArtists?: Array<JellyfinNameIdReference>;
	AlbumId?: string;
	AlbumPrimaryImageTag?: string;
	ArtistItems?: Array<JellyfinNameIdReference>;
	ChildCount?: number;
	DateCreated?: string;
	GenreItems?: Array<JellyfinNameIdReference>;
	Genres?: Array<string>;
	ImageTags?: Record<string, string>;
	IndexNumber?: number;
	MediaSources?: Array<JellyfinMediaSource>;
	Overview?: string;
	ParentIndexNumber?: number;
	ParentLogoImageTag?: string;
	ParentLogoItemId?: string;
	PlaylistItemId?: string;
	PremiereDate?: string;
	ProductionYear?: number;
	ProviderIds?: Record<string, string | null>;
	RecursiveItemCount?: number;
	RunTimeTicks?: number;
	SortName?: string;
	UserData?: JellyfinUserData;
}

export interface JellyfinArtistItem extends JellyfinBaseItemDto {
	Type: 'MusicArtist';
}

export interface JellyfinAlbumItem extends JellyfinBaseItemDto {
	Type: 'MusicAlbum';
}

export interface JellyfinTrackItem extends JellyfinBaseItemDto {
	HasLyrics?: boolean;
	Type: 'Audio';
}

export interface JellyfinLyricLine {
	Start?: number;
	Text?: string;
}

export interface JellyfinLyricMetadata {
	IsSynced?: boolean;
}

export interface JellyfinLyricDto {
	Lyrics?: Array<JellyfinLyricLine>;
	Metadata?: JellyfinLyricMetadata;
}

export interface JellyfinPlaylistItem extends JellyfinBaseItemDto {
	ItemIds?: Array<string>;
	Type: 'Playlist';
}

export interface JellyfinGenreItem extends JellyfinBaseItemDto {
	Type: 'MusicGenre';
}

export interface JellyfinPlaylistDetailsDto {
	ItemIds?: Array<string>;
}

// a `/Years` result item: its Type is "Year" (outside the music item types) so it stays separate from JellyfinBaseItemDto
export interface JellyfinYearItem {
	Name?: string;
	ProductionYear?: number;
}

export interface JellyfinLibraryItem {
	CollectionType?: string;
	Id: string;
	Name: string;
}

export interface JellyfinUserDto {
	Id: string;
	Name: string;
}

export interface JellyfinListEnvelope<TItem> {
	Items: Array<TItem>;
	StartIndex: number;
	TotalRecordCount: number;
}

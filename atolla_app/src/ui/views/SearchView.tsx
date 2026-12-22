import res from 'atolla_app/res';
import Strings from 'atolla_app/src/Strings';
import type { LanguageCode } from 'atolla_core/src/Language';
import type { Album } from 'atolla_core/src/models/Album';
import type { Artist } from 'atolla_core/src/models/Artist';
import type { Playlist } from 'atolla_core/src/models/Playlist';
import type { SearchResults } from 'atolla_core/src/models/Search';
import type { Track } from 'atolla_core/src/models/Track';
import type { Transport } from 'atolla_core/src/transports/Transport';
import type { DownloadService } from 'atolla_player/src/services/DownloadService';
import type { PlaylistEditService } from 'atolla_player/src/services/PlaylistEditService';
import type { PlaybackStore } from 'atolla_player/src/stores/Playback';
import type { CancelablePromise } from 'valdi_core/src/CancelablePromise';
import { StatefulComponent } from 'valdi_core/src/Component';
import { ElementRef } from 'valdi_core/src/ElementRef';
import { Style } from 'valdi_core/src/Style';
import type { DetachedSlot } from 'valdi_core/src/slot/DetachedSlot';
import type { NavigationController } from 'valdi_navigation/src/NavigationController';
import type {
	ImageView,
	Label,
	Layout,
	ScrollView,
	TextField,
	View,
} from 'valdi_tsx/src/NativeTemplateElements';
import type { AudioMuseTransport } from '../../integrations/audiomuse/Transport';
import type { LogoColorCheckService } from '../../services/LogoColorCheckService';
import type { LyricsService } from '../../services/LyricsService';
import type { NetworkStatus } from '../../services/NetworkStatus';
import type { PaletteGenerationQueue } from '../../services/PaletteGenerationQueue';
import { findTracksInOrder, runSearch, type SearchOutcome } from '../../services/Search';
import { type ToastService, ToastTypes } from '../../services/ToastService';
import type { ViewCache } from '../../services/ViewCache';
import { type PinnedItemsStore, pinnedItemId } from '../../stores/PinnedItems';
import type { Preferences } from '../../stores/Preferences';
import type { SearchStore } from '../../stores/Search';
import { theme } from '../../theme';
import { CancelableController } from '../../utils/CancelableController';
import { LoadingSpinner } from '../animations/LoadingSpinner';
import { type Card, CardGrid } from '../components/CardGrid';
import { TappableIcon } from '../components/TappableIcon';
import { TrackList, type TrackListEntry } from '../components/TrackList';
import { openCardContextMenu } from '../flows/CardContextMenu';
import { closeSlot } from '../flows/ModalSlotFlow';
import { type DetailPushDeps, pushAlbum, pushArtist, pushPlaylist } from '../flows/PushDetail';
import { openTrackContextMenu } from '../flows/TrackContextMenu';
import type { CardContextMenuCard } from '../modals/CardContextMenu';

type SearchStatus = 'idle' | 'loading' | 'success' | 'empty' | 'error';

export interface SearchViewModel {
	active: boolean;
	audioMuse: AudioMuseTransport | null;
	downloadService: DownloadService;
	logoColorCheckService: LogoColorCheckService;
	lyricsService: LyricsService;
	modalSlot: DetachedSlot;
	navigationController: NavigationController;
	networkStatus: NetworkStatus;
	onNavigateToLibraryResult?: (target: SearchLibraryNavigationTarget) => void;
	paletteQueue: PaletteGenerationQueue;
	pinnedItemsStore?: PinnedItemsStore;
	playbackStore: PlaybackStore;
	playlistEditService: PlaylistEditService;
	preferences: Preferences;
	searchStore: SearchStore;
	toastService: ToastService;
	transport: Transport;
	viewCache: ViewCache;
}

export type SearchLibraryNavigationTarget =
	| {
			album: Album;
			kind: 'album';
	  }
	| {
			artist: Artist;
			kind: 'artist';
	  }
	| {
			kind: 'playlist';
			playlist: Playlist;
	  };

const DESCRIPTION_MIX_CARD_ID = 'search-description-mix';

interface SearchState {
	contextMenuCard: CardContextMenuCard | null;
	descriptionMix: Array<string>;
	errorMessage: string | null;
	lastSubmittedQuery: string;
	query: string;
	recentSearches: Array<string>;
	results: SearchResults;
	revision: number;
	status: SearchStatus;
}

export class SearchView extends StatefulComponent<SearchViewModel, SearchState> {
	private cachedAlbumCards: Array<Card> = [];
	private cachedAlbumCardsSource?: Array<Album>;
	private cachedArtistCards: Array<Card> = [];
	private cachedArtistCardsSource?: Array<Artist>;
	private cachedMixCards: Array<Card> = [];
	private cachedMixCardsLanguage?: LanguageCode;
	private cachedMixCardsSource?: Array<string>;
	private cachedPlaylistCards: Array<Card> = [];
	private cachedPlaylistCardsSource?: Array<Playlist>;
	private cachedTrackEntries: Array<TrackListEntry> = [];
	private cachedTrackEntriesSource?: Array<Track>;
	private cardContextMenuCard: CardContextMenuCard | null = null;
	private playlistFlow = new CancelableController(() => this.isDestroyed());
	private requestVersion = 0;
	private recentSearchTapHandlers = new Map<string, () => void>();
	private search?: CancelablePromise<SearchOutcome>;
	private searchInputRef = new ElementRef();

	state: SearchState = {
		contextMenuCard: null,
		descriptionMix: [],
		errorMessage: null,
		lastSubmittedQuery: '',
		query: '',
		recentSearches: [],
		results: {
			albums: [],
			artists: [],
			playlists: [],
			tracks: [],
		},
		revision: 0,
		status: 'idle',
	};

	onCreate(): void {
		this.registerDisposable(this.viewModel.preferences.subscribe(this.bump));
		this.registerDisposable(() => this.cancelInFlightSearch());
		this.registerDisposable(this.playlistFlow.cancel);

		if (this.viewModel.active) {
			this.focusSearchInput();
		}

		this.viewModel.searchStore.getRecentSearches().then((recentSearches) => {
			if (this.isDestroyed()) {
				return;
			}
			this.setState({
				recentSearches,
			});
		});
	}

	onRender(): void {
		const { descriptionMix, query, recentSearches, results, status } = this.state;

		<layout accessibilityLabel='search-view' style={styles.searchRoot}>
			<scroll style={styles.scroll}>
				<view style={styles.root}>
					<view
						accessibilityId='search-bar'
						accessibilityLabel='search-bar'
						style={styles.searchBar}
					>
						<view
							accessibilityId='search-submit'
							accessibilityLabel='search-submit'
							onTap={this.handleSearchIconTap}
						>
							<image src={res.search} style={styles.searchIcon} tint={theme.colors.white} />
						</view>
						<textfield
							accessibilityId='search-input'
							accessibilityLabel='search-input'
							autocapitalization='none'
							font={theme.text.main.font}
							keyboardAppearance='dark'
							onChange={this.handleQueryChange}
							onReturn={this.handleSearchKeyboardSubmit}
							placeholder={Strings.searchPlaceholder()}
							ref={this.searchInputRef}
							returnKeyText='search'
							style={styles.searchInput}
							value={query}
						/>
						{query.length > 0 && (
							<TappableIcon
								accessibilityId='search-clear'
								animationsEnabled={this.viewModel.preferences.animationsEnabled}
								hitSize={24}
								icon={res.close}
								iconSize={16}
								onTap={this.handleClearTap}
								tint={theme.colors.grey}
							/>
						)}
					</view>

					{status === 'loading' && (
						<layout style={styles.loadingRow}>
							<LoadingSpinner accessibilityId='search-loading-spinner' size={20} />
							<label style={styles.loadingLabel} value={Strings.searchLoading()} />
						</layout>
					)}

					{status === 'error' && (
						<view style={styles.infoContainer}>
							<label style={styles.errorTitle} value={Strings.searchFailed()} />
							<label
								style={styles.errorText}
								value={this.state.errorMessage ?? Strings.searchCouldNotSearch()}
							/>
							<view
								accessibilityId='search-retry'
								accessibilityLabel='search-retry'
								onTap={this.handleRetryTap}
								style={styles.retryButton}
							>
								<label style={styles.retryButtonText} value={Strings.searchRetry()} />
							</view>
						</view>
					)}

					{status === 'empty' && (
						<view style={styles.infoContainer}>
							<label style={styles.emptyTitle} value={Strings.searchEmpty()} />
						</view>
					)}

					{status === 'success' && (
						<layout style={styles.resultsContainer}>
							{descriptionMix.length > 0 && (
								<layout style={styles.section}>
									{this.renderSectionTitle(Strings.searchSectionMix())}
									<CardGrid
										accessibilityId='search-mix-grid'
										cards={this.createMixCards(descriptionMix)}
										columnCount={this.viewModel.preferences.gridColumns}
										onCardTap={this.handleMixCardTap}
									/>
								</layout>
							)}

							{results.artists.length > 0 && (
								<layout style={styles.section}>
									{this.renderSectionTitle(Strings.searchSectionArtists())}
									<CardGrid
										accessibilityId='search-artists-grid'
										cards={this.createArtistCards(results.artists)}
										columnCount={this.viewModel.preferences.gridColumns}
										onCardLongPress={this.handleArtistCardLongPress}
										onCardTap={this.handleArtistCardTap}
									/>
								</layout>
							)}

							{results.albums.length > 0 && (
								<layout style={styles.section}>
									{this.renderSectionTitle(Strings.searchSectionAlbums())}
									<CardGrid
										accessibilityId='search-albums-grid'
										cards={this.createAlbumCards(results.albums)}
										columnCount={this.viewModel.preferences.gridColumns}
										onCardLongPress={this.handleAlbumCardLongPress}
										onCardTap={this.handleAlbumCardTap}
									/>
								</layout>
							)}

							{results.playlists.length > 0 && (
								<layout style={styles.section}>
									{this.renderSectionTitle(Strings.searchSectionPlaylists())}
									<CardGrid
										accessibilityId='search-playlists-grid'
										cards={this.createPlaylistCards(results.playlists)}
										columnCount={this.viewModel.preferences.gridColumns}
										onCardLongPress={this.handlePlaylistCardLongPress}
										onCardTap={this.handlePlaylistCardTap}
									/>
								</layout>
							)}

							{results.tracks.length > 0 && (
								<layout style={styles.section}>
									{this.renderSectionTitle(Strings.searchSectionTracks())}
									<TrackList
										onTrackLongPress={this.handleTrackLongPress}
										onTrackTap={this.handleTrackTap}
										tracks={this.createTrackEntries(results.tracks)}
									/>
								</layout>
							)}
						</layout>
					)}

					<layout style={styles.recentSection}>
						<label style={styles.sectionTitle} value={Strings.searchSectionRecent()} />
						{recentSearches.length === 0 ? (
							<label style={styles.recentEmpty} value={Strings.searchNoRecent()} />
						) : (
							recentSearches.map((term) => (
								<view
									accessibilityId={`recent-search-${term}`}
									key={term}
									onTap={this.getRecentSearchTapHandler(term)}
									style={styles.recentSearchChip}
								>
									<image
										src={res.search}
										style={styles.recentSearchIcon}
										tint={theme.colors.grey}
									/>
									<label style={styles.recentSearchText} value={term} />
								</view>
							))
						)}
					</layout>
				</view>
			</scroll>
		</layout>;
	}

	onViewModelUpdate(prevViewModel?: SearchViewModel): void {
		if (!prevViewModel) {
			return;
		}

		if (prevViewModel.active || !this.viewModel.active) {
			return;
		}

		this.focusSearchInput();
	}

	private blurSearchInput(): void {
		this.searchInputRef.setAttribute('focused', false);
	}

	private bump = (): void => {
		this.setState({
			revision: this.state.revision + 1,
		});
	};

	private cancelInFlightSearch(): void {
		this.search?.cancel?.();
		this.search = undefined;
	}

	private createAlbumCards(albums: Array<Album>): Array<Card> {
		if (albums !== this.cachedAlbumCardsSource) {
			this.cachedAlbumCardsSource = albums;
			this.cachedAlbumCards = albums.map((album) => ({
				artworkKey: album.imageUrl ?? '',
				id: album.id,
				kind: 'album',
				primaryText: album.name,
				secondaryText: album.artistName,
			}));
		}

		return this.cachedAlbumCards;
	}

	private createArtistCards(artists: Array<Artist>): Array<Card> {
		if (artists !== this.cachedArtistCardsSource) {
			this.cachedArtistCardsSource = artists;
			this.cachedArtistCards = artists.map((artist) => ({
				artworkKey: artist.imageUrl ?? '',
				id: artist.id,
				kind: 'artist',
				primaryText: artist.name,
				secondaryText: '',
			}));
		}

		return this.cachedArtistCards;
	}

	private createMixCards(descriptionMix: Array<string>): Array<Card> {
		const { language } = this.viewModel.preferences;
		if (descriptionMix !== this.cachedMixCardsSource || language !== this.cachedMixCardsLanguage) {
			this.cachedMixCardsSource = descriptionMix;
			this.cachedMixCardsLanguage = language;
			this.cachedMixCards = [
				{
					artworkKey: '',
					icon: res.descriptionmix,
					id: DESCRIPTION_MIX_CARD_ID,
					kind: 'playlist',
					primaryText: Strings.searchDescriptionMix(this.state.lastSubmittedQuery.toUpperCase()),
					secondaryText: '',
				},
			];
		}

		return this.cachedMixCards;
	}

	private createPlaylistCards(playlists: Array<Playlist>): Array<Card> {
		if (playlists !== this.cachedPlaylistCardsSource) {
			this.cachedPlaylistCardsSource = playlists;
			this.cachedPlaylistCards = playlists.map((playlist) => ({
				artworkKey: playlist.imageUrl ?? '',
				id: playlist.id,
				kind: 'playlist',
				primaryText: playlist.name,
				secondaryText: '',
			}));
		}

		return this.cachedPlaylistCards;
	}

	private createTrackEntries(tracks: Array<Track>): Array<TrackListEntry> {
		if (tracks !== this.cachedTrackEntriesSource) {
			this.cachedTrackEntriesSource = tracks;
			this.cachedTrackEntries = tracks.map((track) => ({
				artworkId: track.albumId ?? null,
				artworkSource: track.albumImageUrl ?? null,
				id: track.id,
				meta: track.artistName ?? track.albumName ?? '',
				title: track.name,
				track,
			}));
		}

		return this.cachedTrackEntries;
	}

	private focusSearchInput(): void {
		Promise.resolve().then(() => {
			if (this.isDestroyed()) {
				return;
			}
			this.searchInputRef.setAttribute('focused', true);
			this.searchInputRef.setAttribute('selection', [
				this.state.query.length,
				this.state.query.length,
			]);
			setTimeout(() => {
				if (this.isDestroyed()) {
					return;
				}
				this.searchInputRef.setAttribute('focused', true);
				this.searchInputRef.setAttribute('selection', [
					this.state.query.length,
					this.state.query.length,
				]);
			}, 32);
		});
	}

	private getRecentSearchTapHandler(term: string): () => void {
		const existingHandler = this.recentSearchTapHandlers.get(term);
		if (existingHandler) {
			return existingHandler;
		}

		const createdHandler = (): void => {
			this.blurSearchInput();
			this.setState({
				query: term,
			});
			this.handleSubmitSearch(term);
		};
		this.recentSearchTapHandlers.set(term, createdHandler);
		return createdHandler;
	}

	private handleAlbumCardLongPress = (card: {
		id: string;
		kind: 'album' | 'artist' | 'genre' | 'playlist';
	}): void => {
		const album = this.state.results.albums.find((a) => a.id === card.id);
		if (!album) return;
		this.setState({
			contextMenuCard: {
				album,
				kind: 'album',
			},
		});
		this.openCardContextMenu({
			album,
			kind: 'album',
		});
	};

	private handleArtistCardLongPress = (card: {
		id: string;
		kind: 'album' | 'artist' | 'genre' | 'playlist';
	}): void => {
		const artist = this.state.results.artists.find((a) => a.id === card.id);
		if (!artist) return;
		this.setState({
			contextMenuCard: {
				artist,
				kind: 'artist',
			},
		});
		this.openCardContextMenu({
			artist,
			kind: 'artist',
		});
	};

	private handleClearTap = (): void => {
		this.setState({
			query: '',
		});
		this.focusSearchInput();
	};

	private handleContextMenuDismiss = (): void => {
		closeSlot(this.viewModel.modalSlot);

		this.setState({
			contextMenuCard: null,
		});
	};

	private handlePlaylistCardLongPress = (card: {
		id: string;
		kind: 'album' | 'artist' | 'genre' | 'playlist';
	}): void => {
		const playlist = this.state.results.playlists.find((p) => p.id === card.id);
		if (!playlist) return;
		this.setState({
			contextMenuCard: {
				kind: 'playlist',
				playlist,
			},
		});
		this.openCardContextMenu({
			kind: 'playlist',
			playlist,
		});
	};

	handleSubmitSearch = (query: unknown): void => {
		const trimmedQuery = normalizeSearchInput(query).trim();
		if (!trimmedQuery) {
			this.requestVersion += 1;
			this.cancelInFlightSearch();
			this.setState({
				descriptionMix: [],
				errorMessage: null,
				lastSubmittedQuery: '',
				results: {
					albums: [],
					artists: [],
					playlists: [],
					tracks: [],
				},
				status: 'idle',
			});
			return;
		}

		this.requestVersion += 1;
		const currentRequestVersion = this.requestVersion;
		this.cancelInFlightSearch();
		this.setState({
			descriptionMix: [],
			errorMessage: null,
			lastSubmittedQuery: trimmedQuery,
			query: trimmedQuery,
			results: {
				albums: [],
				artists: [],
				playlists: [],
				tracks: [],
			},
			status: 'loading',
		});

		this.viewModel.searchStore.addRecentSearch(trimmedQuery).then((recentSearches) => {
			if (this.isDestroyed() || currentRequestVersion !== this.requestVersion) {
				return;
			}

			this.setState({
				recentSearches,
			});
		});

		const search = runSearch(trimmedQuery, {
			audioMuse: this.viewModel.audioMuse,
			lyrics: this.viewModel.lyricsService,
			transport: this.viewModel.transport,
		});
		this.search = search;
		search.then(
			({ descriptionMix, results }) => {
				if (this.isDestroyed() || currentRequestVersion !== this.requestVersion) {
					return;
				}
				this.search = undefined;

				const hasResults =
					results.tracks.length > 0 ||
					results.albums.length > 0 ||
					results.artists.length > 0 ||
					results.playlists.length > 0;

				this.setState({
					descriptionMix,
					results,
					status: hasResults ? 'success' : 'empty',
				});
			},
			(error) => {
				if (this.isDestroyed() || currentRequestVersion !== this.requestVersion) {
					return;
				}
				this.search = undefined;

				this.setState({
					descriptionMix: [],
					errorMessage: error instanceof Error ? error.message : 'Could not search right now.',
					results: {
						albums: [],
						artists: [],
						playlists: [],
						tracks: [],
					},
					status: 'error',
				});
			},
		);
	};

	private handleTrackLongPress = (track: Track): void => {
		openTrackContextMenu(track, this.viewModel.modalSlot, {
			animationsEnabled: this.viewModel.preferences.animationsEnabled,
			gridColumns: this.viewModel.preferences.gridColumns,
			logoColorCheckService: this.viewModel.logoColorCheckService,
			lyricsService: this.viewModel.lyricsService,
			onAlbumTap: undefined,
			onArtistTap: (artist) => this.navigateToArtistId(artist.id),
			onDismiss: () => {},
			onPlaylistCreated: (playlist) => {
				pushPlaylist(this.viewModel.navigationController, this.detailDeps(), playlist);
			},
			playbackStore: this.viewModel.playbackStore,
			toastService: this.viewModel.toastService,
			transport: this.viewModel.transport,
		});
	};

	private detailDeps(): DetailPushDeps {
		return {
			downloadService: this.viewModel.downloadService,
			logoColorCheckService: this.viewModel.logoColorCheckService,
			lyricsService: this.viewModel.lyricsService,
			modalSlot: this.viewModel.modalSlot,
			networkStatus: this.viewModel.networkStatus,
			onNavigateToArtist: (artistId) => this.navigateToArtistId(artistId),
			paletteQueue: this.viewModel.paletteQueue,
			pinnedItemsStore: this.viewModel.pinnedItemsStore,
			playbackStore: this.viewModel.playbackStore,
			playlistEditService: this.viewModel.playlistEditService,
			preferences: this.viewModel.preferences,
			toastService: this.viewModel.toastService,
			transport: this.viewModel.transport,
			viewCache: this.viewModel.viewCache,
		};
	}

	private navigateToArtistId(artistId: string): void {
		if (!artistId) {
			return;
		}
		// best-effort: navigate on the id; ArtistView self-heals the name/image
		pushArtist(this.viewModel.navigationController, this.detailDeps(), {
			id: artistId,
			name: '',
		});
	}

	private openCardContextMenu(card: CardContextMenuCard): void {
		this.cardContextMenuCard = card;
		const onArtistTap =
			card.kind === 'album' || card.kind === 'artist'
				? this.handleCardContextMenuArtistTap
				: undefined;
		const id = pinnedItemId(card);

		openCardContextMenu(this.viewModel.modalSlot, {
			animationsEnabled: this.viewModel.preferences.animationsEnabled,
			card,
			gridColumns: this.viewModel.preferences.gridColumns,
			isPinned: this.viewModel.pinnedItemsStore?.isPinned(card.kind, id) ?? false,
			logoColorCheckService: this.viewModel.logoColorCheckService,
			onArtistTap: onArtistTap,
			onDismiss: this.handleContextMenuDismiss,
			onEntityTap: this.handleCardContextMenuEntityTap,
			onPin: () => {
				void this.viewModel.pinnedItemsStore?.pin(card);
			},
			onPlaylistCreated: (playlist) => {
				pushPlaylist(this.viewModel.navigationController, this.detailDeps(), playlist);
			},
			onUnpin: () => {
				void this.viewModel.pinnedItemsStore?.unpin(card.kind, id);
			},
			playbackStore: this.viewModel.playbackStore,
			playlistFlow: this.playlistFlow,
			toastService: this.viewModel.toastService,
			transport: this.viewModel.transport,
		});
	}

	private handleCardContextMenuArtistTap = (): void => {
		const card = this.cardContextMenuCard;
		if (!card) return;
		this.handleContextMenuDismiss();
		if (card.kind === 'artist') {
			this.handleArtistTap(card.artist.id);
			return;
		}
		if (card.kind !== 'album') return;

		this.navigateToArtistId(card.album.artistId);
	};

	private handleCardContextMenuEntityTap = (): void => {
		const card = this.cardContextMenuCard;
		if (!card) return;
		this.handleContextMenuDismiss();
		if (card.kind === 'album') this.handleAlbumTap(card.album.id);
		if (card.kind === 'artist') this.handleArtistTap(card.artist.id);
		if (card.kind === 'playlist') this.handlePlaylistTap(card.playlist.id);
	};

	private handleQueryChange = (value: unknown): void => {
		this.setState({
			query: normalizeSearchInput(value),
		});
	};

	private handleSearchKeyboardSubmit = (value?: unknown): void => {
		const submittedQuery = normalizeSearchInput(value);
		this.handleSubmitSearch(submittedQuery || this.state.query);
	};

	private handleSearchIconTap = (): void => {
		this.blurSearchInput();
		this.handleSubmitSearch(this.state.query);
	};

	private handleRetryTap = (): void => {
		this.handleSubmitSearch(this.state.lastSubmittedQuery);
	};

	handleTrackTap = (trackId: string): void => {
		const trackIndex = this.state.results.tracks.findIndex((track) => track.id === trackId);
		if (trackIndex < 0) {
			return;
		}

		const track = this.state.results.tracks[trackIndex];
		this.viewModel.playbackStore.playTracks([
			track,
		]);
		const artistId = track.artistId;
		if (artistId) {
			this.viewModel.transport.getArtistLogoUrl(artistId).then((logoUrl) => {
				if (logoUrl) {
					this.viewModel.playbackStore.setArtistLogoUrl(artistId, logoUrl);
				}
			});
		}
	};

	private handleAlbumCardTap = (card: {
		id: string;
		kind: 'album' | 'artist' | 'genre' | 'playlist';
	}): void => {
		this.handleAlbumTap(card.id);
	};

	private handleArtistCardTap = (card: {
		id: string;
		kind: 'album' | 'artist' | 'genre' | 'playlist';
	}): void => {
		this.handleArtistTap(card.id);
	};

	private handleMixCardTap = (): void => {
		const { playbackStore, toastService, transport } = this.viewModel;
		const reportFailure = (): void => {
			toastService.show({
				message: Strings.mixFailedToast(),
				variant: ToastTypes.error,
			});
		};

		findTracksInOrder(transport, this.state.descriptionMix).then((mix) => {
			if (mix.length === 0) {
				reportFailure();
				return;
			}

			playbackStore.playTracks(mix, 0);
		}, reportFailure);
	};

	private handlePlaylistCardTap = (card: {
		id: string;
		kind: 'album' | 'artist' | 'genre' | 'playlist';
	}): void => {
		this.handlePlaylistTap(card.id);
	};

	handleAlbumTap = (albumId: string): void => {
		const album = this.state.results.albums.find((candidate) => candidate.id === albumId);
		if (!album) {
			return;
		}

		if (this.viewModel.onNavigateToLibraryResult) {
			this.viewModel.onNavigateToLibraryResult({
				album,
				kind: 'album',
			});
			return;
		}

		pushAlbum(this.viewModel.navigationController, this.detailDeps(), album);
	};

	handleArtistTap = (artistId: string): void => {
		const artist = this.state.results.artists.find((candidate) => candidate.id === artistId);
		if (!artist) {
			return;
		}

		if (this.viewModel.onNavigateToLibraryResult) {
			this.viewModel.onNavigateToLibraryResult({
				artist,
				kind: 'artist',
			});
			return;
		}

		pushArtist(this.viewModel.navigationController, this.detailDeps(), artist);
	};

	handlePlaylistTap = (playlistId: string): void => {
		const playlist = this.state.results.playlists.find((candidate) => candidate.id === playlistId);
		if (!playlist) {
			return;
		}

		if (this.viewModel.onNavigateToLibraryResult) {
			this.viewModel.onNavigateToLibraryResult({
				kind: 'playlist',
				playlist,
			});
			return;
		}

		pushPlaylist(this.viewModel.navigationController, this.detailDeps(), playlist);
	};

	private renderSectionTitle(title: string): void {
		<label style={styles.sectionTitle} value={title} />;
	}
}

function normalizeSearchInput(value: unknown): string {
	if (typeof value === 'string') {
		return value;
	}

	if (typeof value === 'number') {
		return String(value);
	}

	if (value && typeof value === 'object') {
		const candidate = value as {
			nativeEvent?: {
				text?: unknown;
				value?: unknown;
			};
			query?: unknown;
			text?: unknown;
			value?: unknown;
		};

		const direct = candidate.text ?? candidate.value ?? candidate.query;
		if (typeof direct === 'string') {
			return direct;
		}

		const native = candidate.nativeEvent?.text ?? candidate.nativeEvent?.value;
		if (typeof native === 'string') {
			return native;
		}
	}

	return '';
}

const styles = {
	emptyText: new Style<Label>({
		...theme.text.sub,
		marginTop: theme.scale(8),
		textAlign: 'center',
	}),
	emptyTitle: new Style<Label>({
		...theme.text.mainBold,
		marginBottom: theme.scale(20),
		textAlign: 'center',
	}),
	errorText: new Style<Label>({
		...theme.text.sub,
		marginTop: theme.scale(4),
		textAlign: 'center',
	}),
	errorTitle: new Style<Label>({
		...theme.text.mainBold,
		color: theme.colors.destructive,
		textAlign: 'center',
	}),
	infoContainer: new Style<Layout>({
		alignItems: 'center',
		paddingBottom: theme.scale(16),
		paddingTop: theme.scale(16),
		width: '100%',
	}),
	loadingLabel: new Style<Label>({
		...theme.text.sub,
		marginLeft: theme.scale(8),
	}),
	loadingRow: new Style<Layout>({
		alignItems: 'center',
		flexDirection: 'row',
		justifyContent: 'center',
		paddingBottom: theme.scale(8),
		paddingTop: theme.scale(8),
	}),
	recentEmpty: new Style<Label>({
		...theme.text.sub,
		marginTop: theme.scale(8),
	}),
	recentSearchChip: new Style<View>({
		flexDirection: 'row',
		flexGrow: 1,
		marginTop: theme.scale(4),
		padding: theme.scale(4),
		width: '100%',
	}),
	recentSearchIcon: new Style<ImageView>({
		height: theme.scale(18),
		margin: theme.scale(10),
		width: theme.scale(18),
	}),
	recentSearchText: new Style<Label>({
		...theme.text.subLarger,
	}),
	recentSection: new Style<Layout>({
		marginTop: theme.scale(8),
		paddingBottom: theme.scale(12),
		width: '100%',
	}),
	resultsContainer: new Style<Layout>({
		marginTop: theme.scale(10),
		width: '100%',
	}),
	retryButton: new Style<View>({
		backgroundColor: theme.colors.bgAccent,
		borderRadius: theme.radius.default,
		paddingBottom: theme.scale(8),
		paddingLeft: theme.scale(12),
		paddingRight: theme.scale(12),
		paddingTop: theme.scale(8),
	}),
	retryButtonText: new Style<Label>({
		...theme.text.main,
		color: theme.colors.active,
	}),
	root: new Style<View>({
		padding: theme.scale(20),
		paddingTop: theme.padding.scrollHeader(null),
		width: '100%',
	}),
	scroll: new Style<ScrollView>({
		backgroundColor: theme.colors.bg,
		flexGrow: 1,
		paddingBottom: theme.padding.scrollBottom,
		width: '100%',
	}),
	searchBar: new Style<View>({
		alignItems: 'center',
		backgroundColor: 'transparent',
		borderColor: theme.colors.white,
		borderRadius: theme.radius.pill,
		borderWidth: 1,
		flexDirection: 'row',
		marginBottom: theme.scale(20),
		padding: theme.scale(12),
	}),
	searchIcon: new Style<ImageView>({
		height: theme.scale(24),
		width: theme.scale(24),
	}),
	searchInput: new Style<TextField>({
		...theme.text.main,
		color: theme.colors.white,
		flexGrow: 1,
		marginLeft: theme.scale(20),
	}),
	searchRoot: new Style<Layout>({
		flexGrow: 1,
		width: '100%',
	}),
	section: new Style<Layout>({
		marginBottom: theme.scale(18),
		width: '100%',
	}),
	sectionTitle: new Style<Label>({
		...theme.text.mutedHeader,
		marginBottom: theme.scale(8),
	}),
};

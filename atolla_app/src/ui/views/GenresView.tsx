import Strings from 'atolla_app/src/Strings';
import type { Genre } from 'atolla_core/src/models/Genre';
import { buildImageSource } from 'atolla_core/src/services/ImageSource';
import type { Transport } from 'atolla_core/src/transports/Transport';
import { matchesLetterFilter } from 'atolla_core/src/utils/SortKey';
import type { DownloadService } from 'atolla_player/src/services/DownloadService';
import type { PlaylistEditService } from 'atolla_player/src/services/PlaylistEditService';
import type { PlaybackStore } from 'atolla_player/src/stores/Playback';
import { StatefulComponent } from 'valdi_core/src/Component';
import { Style } from 'valdi_core/src/Style';
import type { DetachedSlot } from 'valdi_core/src/slot/DetachedSlot';
import type { NavigationController } from 'valdi_navigation/src/NavigationController';
import type { ScrollView, View } from 'valdi_tsx/src/NativeTemplateElements';
import { preloadAtollaImages } from '../../ImageLoaderBootstrap';
import type { LogoColorCheckService } from '../../services/LogoColorCheckService';
import type { LyricsService } from '../../services/LyricsService';
import type { NetworkStatus } from '../../services/NetworkStatus';
import type { PaletteGenerationQueue } from '../../services/PaletteGenerationQueue';
import type { ToastService } from '../../services/ToastService';
import type { ViewCache } from '../../services/ViewCache';
import type { PinnedItemsStore } from '../../stores/PinnedItems';
import type { Preferences } from '../../stores/Preferences';
import { theme } from '../../theme';
import { CancelableController } from '../../utils/CancelableController';
import { type Card, CardGrid } from '../components/CardGrid';
import { EmptyState } from '../components/EmptyState';
import { RefreshableScroll } from '../components/RefreshableScroll';
import { openCardContextMenu } from '../flows/CardContextMenu';
import { type DetailPushDeps, pushGenre } from '../flows/PushDetail';
import type { CardContextMenuCard } from '../modals/CardContextMenu';
import { createPagedGridController, gridPaginationConfig } from '../pagination/Grid';

interface GenresViewModel {
	downloadService: DownloadService;
	isOfflineMode: boolean;
	letterFilter?: string | null;
	logoColorCheckService: LogoColorCheckService;
	lyricsService: LyricsService;
	modalSlot: DetachedSlot;
	navigationController: NavigationController;
	networkStatus: NetworkStatus;
	offlineDataInvalidations: number;
	onNavigateToArtist: (artistId: string) => void;
	paletteQueue: PaletteGenerationQueue;
	pinnedItemsStore?: PinnedItemsStore;
	playbackStore: PlaybackStore;
	playlistEditService: PlaylistEditService;
	preferences: Preferences;
	toastService: ToastService;
	transport: Transport;
	viewCache: ViewCache;
}

interface GenresState {
	contextMenuCard: CardContextMenuCard | null;
	genres: Array<Genre>;
	hasMore: boolean;
	isLoadingNextPage: boolean;
	isRefreshing: boolean;
	nextPageFailed: boolean;
	page: number;
	revision: number;
}

export class GenresView extends StatefulComponent<GenresViewModel, GenresState> {
	private cachedDisplayGenres: Array<Genre> = [];
	private cachedDisplayGenresRef: Array<Genre> | null = null;
	private cachedDisplayLetterFilter: string | null | undefined = undefined;
	private cachedGenreCards: Array<Card> = [];
	private cachedGenreCardsSource: Array<Genre> | null = null;
	private playlistFlow = new CancelableController(() => this.isDestroyed());

	state: GenresState = {
		contextMenuCard: null,
		genres: [],
		hasMore: true,
		isLoadingNextPage: false,
		isRefreshing: false,
		nextPageFailed: false,
		page: 0,
		revision: 0,
	};

	onCreate(): void {
		this.registerDisposable(this.viewModel.preferences.subscribe(this.bump));
		this.registerDisposable(() => this.pagedGridController.dispose());
		this.registerDisposable(this.playlistFlow.cancel);
		this.seedFromCache();
		void this.loadInitialPages();
	}

	onRender(): void {
		const { gridColumns } = this.viewModel.preferences;
		const cards = this.createGenreCards(this.getDisplayGenres());

		<view style={styles.container}>
			<RefreshableScroll
				accessibilityId='library-genres'
				isRefreshing={this.state.isRefreshing}
				onRefresh={this.handleRefresh}
				style={styles.scroll}
			>
				<CardGrid
					accessibilityId='library-genres-grid'
					cards={cards}
					columnCount={gridColumns}
					infiniteScrollTriggerRatio={gridPaginationConfig.nextPageTriggerRatio}
					isLoadingMore={this.state.isLoadingNextPage}
					onCardLongPress={this.handleGenreCardLongPress}
					onCardTap={this.handleGenreCardTap}
					onLoadMore={this.state.hasMore && !this.state.nextPageFailed ? this.loadMore : undefined}
					onRetryLoadMore={this.state.nextPageFailed ? this.retryLoadMore : undefined}
				/>
			</RefreshableScroll>
			<EmptyState
				hasMore={this.state.hasMore}
				isOfflineMode={this.viewModel.isOfflineMode}
				itemCount={this.state.genres.length}
				message={Strings.nothingDownloaded()}
			/>
		</view>;
	}

	onViewModelUpdate(prevViewModel?: GenresViewModel): void {
		if (!prevViewModel) {
			return;
		}

		const offlineChanged = this.viewModel.isOfflineMode !== prevViewModel.isOfflineMode;
		const offlineDataInvalidated =
			this.viewModel.isOfflineMode &&
			this.viewModel.offlineDataInvalidations !== prevViewModel.offlineDataInvalidations;

		if (!offlineChanged && !offlineDataInvalidated) {
			return;
		}

		this.pagedGridController.reset();
		this.setState({
			genres: [],
			hasMore: true,
			isLoadingNextPage: false,
			nextPageFailed: false,
			page: 0,
		});
		this.seedFromCache();
		void this.loadInitialPages();
	}

	private bump = (): void => {
		this.setState({
			revision: this.state.revision + 1,
		});
	};

	private handleContextMenuDismiss = (): void => {
		this.setState({
			contextMenuCard: null,
		});
	};

	private handleContextMenuEntityTap = (): void => {
		const card = this.state.contextMenuCard;
		if (card?.kind !== 'genre') return;
		this.navigateToGenre(card.genre);
	};

	private handleGenreCardTap = (card: {
		id: string;
		kind: 'album' | 'artist' | 'genre' | 'playlist';
	}): void => {
		const genre = this.state.genres.find((candidate) => candidate.id === card.id);
		if (!genre) return;
		this.navigateToGenre(genre);
	};

	private handleGenreCardLongPress = (card: {
		id: string;
		kind: 'album' | 'artist' | 'genre' | 'playlist';
	}): void => {
		const genre = this.state.genres.find((candidate) => candidate.id === card.id);
		if (!genre) return;
		this.setState({
			contextMenuCard: {
				genre,
				kind: 'genre',
			},
		});
		openCardContextMenu(this.viewModel.modalSlot, {
			animationsEnabled: this.viewModel.preferences.animationsEnabled,
			card: {
				genre,
				kind: 'genre',
			},
			gridColumns: this.viewModel.preferences.gridColumns,
			isPinned: this.viewModel.pinnedItemsStore?.isPinned('genre', genre.id) ?? false,
			logoColorCheckService: this.viewModel.logoColorCheckService,
			onDismiss: this.handleContextMenuDismiss,
			onEntityTap: this.handleContextMenuEntityTap,
			onPin: () => {
				void this.viewModel.pinnedItemsStore?.pin({
					genre,
					kind: 'genre',
				});
			},
			onUnpin: () => {
				void this.viewModel.pinnedItemsStore?.unpin('genre', genre.id);
			},
			playbackStore: this.viewModel.playbackStore,
			playlistFlow: this.playlistFlow,
			toastService: this.viewModel.toastService,
			transport: this.viewModel.transport,
		});
	};

	private createGenreCards(genres: Array<Genre>): Array<Card> {
		if (genres !== this.cachedGenreCardsSource) {
			this.cachedGenreCardsSource = genres;
			this.cachedGenreCards = genres.map((genre) => ({
				artworkKey: genre.imageUrl ?? '',
				id: genre.id,
				kind: 'genre',
				primaryText: genre.name,
				secondaryText: '',
			}));
		}

		return this.cachedGenreCards;
	}

	private getDisplayGenres(): Array<Genre> {
		const letterFilter = this.viewModel.letterFilter;

		if (
			this.state.genres === this.cachedDisplayGenresRef &&
			letterFilter === this.cachedDisplayLetterFilter
		) {
			return this.cachedDisplayGenres;
		}

		this.cachedDisplayGenresRef = this.state.genres;
		this.cachedDisplayLetterFilter = letterFilter;
		this.cachedDisplayGenres = letterFilter
			? this.state.genres.filter((g) => matchesLetterFilter(g, letterFilter))
			: this.state.genres;
		return this.cachedDisplayGenres;
	}

	private cacheKey(): string {
		return 'list:genres';
	}

	private handleRefresh = (): void => {
		if (this.state.isRefreshing) {
			return;
		}
		this.viewModel.viewCache.invalidate(this.cacheKey());
		this.pagedGridController.reset();
		this.setState({
			hasMore: true,
			isRefreshing: true,
			nextPageFailed: false,
			page: 0,
		});
		void this.pagedGridController.loadNextPage().then(() => {
			if (!this.isDestroyed()) {
				this.setState({
					isRefreshing: false,
				});
			}
		});
	};

	private seedFromCache(): void {
		const key = this.cacheKey();
		const cached = this.viewModel.viewCache.get<Array<Genre>>(key);
		if (cached && cached.length > 0) {
			this.setState({
				genres: cached,
			});
			return;
		}
		void this.viewModel.viewCache.load<Array<Genre>>(key).then((disk) => {
			if (disk && disk.length > 0 && !this.isDestroyed() && this.state.genres.length === 0) {
				this.setState({
					genres: disk,
				});
			}
		});
	}

	private async loadInitialPages(): Promise<void> {
		await this.pagedGridController.loadNextPage();
	}

	private loadMore = (): void => {
		void this.pagedGridController.loadNextPage();
	};

	private readonly pagedGridController = createPagedGridController<Genre>({
		fetchPage: (page) => this.viewModel.transport.getGenres(page, gridPaginationConfig.pageSize),
		isDestroyed: () => this.isDestroyed(),
		onPageLoaded: (items) => this.preloadGenreImages(items),
		setState: (patch) => {
			if (patch.page === 1 && patch.items) {
				this.viewModel.viewCache.store(this.cacheKey(), patch.items);
			}
			this.setState({
				genres: patch.items ?? this.state.genres,
				hasMore: patch.hasMore ?? this.state.hasMore,
				isLoadingNextPage: patch.isLoadingNextPage ?? this.state.isLoadingNextPage,
				nextPageFailed: patch.nextPageFailed ?? this.state.nextPageFailed,
				page: patch.page ?? this.state.page,
			});
		},
	});

	private preloadGenreImages(items: Array<Genre>): void {
		try {
			preloadAtollaImages(
				items.map((item) =>
					buildImageSource({
						category: 'genre_art',
						id: item.id,
						url: item.imageUrl,
					}),
				),
			);
		} catch {
			// non-Android targets have no native preload bridge
		}
	}

	private detailDeps(): DetailPushDeps {
		return {
			downloadService: this.viewModel.downloadService,
			logoColorCheckService: this.viewModel.logoColorCheckService,
			lyricsService: this.viewModel.lyricsService,
			modalSlot: this.viewModel.modalSlot,
			networkStatus: this.viewModel.networkStatus,
			onNavigateToArtist: this.viewModel.onNavigateToArtist,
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

	private navigateToGenre = (genre: Genre): void => {
		pushGenre(this.viewModel.navigationController, this.detailDeps(), genre);
	};

	private retryLoadMore = (): void => {
		void this.pagedGridController.loadNextPage();
	};
}

const styles = {
	container: new Style<View>({
		flexGrow: 1,
		position: 'relative',
	}),
	scroll: new Style<ScrollView>({
		backgroundColor: theme.colors.bg,
		flexGrow: 1,
		padding: theme.scale(8),
		paddingBottom: theme.padding.scrollBottom,
		paddingTop: theme.padding.scrollHeader(null),
		width: '100%',
	}),
};

import Strings from 'atolla_app/src/Strings';
import type { Album } from 'atolla_core/src/models/Album';
import type { Playlist } from 'atolla_core/src/models/Playlist';
import type { Track } from 'atolla_core/src/models/Track';
import type { TrackPageSort, Transport } from 'atolla_core/src/transports/Transport';
import { fireAndForget } from 'atolla_core/src/utils/Async';
import { TRACK_PAGE_SIZE } from 'atolla_core/src/utils/Pagination';
import type { DownloadService, DownloadState } from 'atolla_player/src/services/DownloadService';
import { resolveDownloadTracks } from 'atolla_player/src/services/DownloadTrackResolver';
import { startPagedPlayback } from 'atolla_player/src/services/PagedPlayback';
import type { PlaylistEditService } from 'atolla_player/src/services/PlaylistEditService';
import { readAllPages, type TrackSource } from 'atolla_player/src/services/TrackSource';
import type { PlaybackStore } from 'atolla_player/src/stores/Playback';
import type { CancelablePromise } from 'valdi_core/src/CancelablePromise';
import { ElementRef } from 'valdi_core/src/ElementRef';
import { Style } from 'valdi_core/src/Style';
import type { DetachedSlot } from 'valdi_core/src/slot/DetachedSlot';
import { INavigatorPageVisibility } from 'valdi_navigation/src/INavigator';
import type { NavigationController } from 'valdi_navigation/src/NavigationController';
import { NavigationPage } from 'valdi_navigation/src/NavigationPage';
import { NavigationPageStatefulComponent } from 'valdi_navigation/src/NavigationPageComponent';
import type { ContentSizeChangeEvent } from 'valdi_tsx/src/GestureEvents';
import type { Label, Layout, ScrollView, View } from 'valdi_tsx/src/NativeTemplateElements';
import { HeaderTabs } from '../../models/App';
import { appServices } from '../../services/AppServices';
import { backNavRouter } from '../../services/BackNavRouter';
import type { LogoColorCheckService } from '../../services/LogoColorCheckService';
import type { LyricsService } from '../../services/LyricsService';
import type { NetworkStatus } from '../../services/NetworkStatus';
import type { PaletteGenerationQueue } from '../../services/PaletteGenerationQueue';
import type { ToastService } from '../../services/ToastService';
import type { ViewCache } from '../../services/ViewCache';
import { HeaderCollapse, headerStore } from '../../stores/Header';
import { type PinnedItemsStore, pinnedItemId } from '../../stores/PinnedItems';
import type { Preferences } from '../../stores/Preferences';
import { theme } from '../../theme';
import { CancelableController } from '../../utils/CancelableController';
import { formatDuration } from '../../utils/Time';
import { DetailHeader } from '../components/DetailHeader';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { LoadingView } from '../components/LoadingView';
import { RefreshableScroll } from '../components/RefreshableScroll';
import { ScrollDragAutoScroller } from '../components/ScrollDragAutoScroller';
import { TrackList } from '../components/TrackList';
import { type DerivedTracks, deriveTracks } from '../components/TrackListEntries';
import { openCardContextMenu } from '../flows/CardContextMenu';
import { closeSlot } from '../flows/ModalSlotFlow';
import { type DetailPushDeps, pushAlbum, pushPlaylist } from '../flows/PushDetail';
import { openTrackContextMenu } from '../flows/TrackContextMenu';
import type { CardContextMenuCard } from '../modals/CardContextMenu';
import { Modal } from '../modals/Modal';

export interface PlaylistViewModel {
	downloadService: DownloadService;
	logoColorCheckService: LogoColorCheckService;
	lyricsService: LyricsService;
	modalSlot: DetachedSlot;
	navigationController: NavigationController;
	networkStatus: NetworkStatus;
	onExitFromSearchNavigation?: () => void;
	onNavigateToArtist: (artistId: string) => void;
	paletteQueue: PaletteGenerationQueue;
	pinnedItemsStore?: PinnedItemsStore;
	playbackStore: PlaybackStore;
	playlist: Playlist;
	playlistEditService: PlaylistEditService;
	preferences: Preferences;
	toastService: ToastService;
	transport: Transport;
	viewCache: ViewCache;
}

interface PlaylistState {
	downloadState: DownloadState;
	hydratedPlaylist: Playlist | null;
	isLoading: boolean;
	isLoadingNextPage: boolean;
	isRefreshing: boolean;
	nextPageFailed: boolean;
	removedTrackPending: {
		index: number;
		track: Track;
	} | null;
	revision: number;
	totalTrackCount: number | null;
	tracks: Array<Track>;
}

interface PlaylistCachePayload {
	hydratedPlaylist: Playlist | null;
	totalTrackCount: number | null;
	tracks: Array<Track>;
}

type PlaylistTracksPage = {
	hasMore: boolean;
	items: Array<Track>;
	totalCount?: number;
};

@NavigationPage(module)
export class PlaylistView extends NavigationPageStatefulComponent<
	PlaylistViewModel,
	PlaylistState
> {
	state: PlaylistState = {
		downloadState: 'not_downloaded',
		hydratedPlaylist: null,
		isLoading: true,
		isLoadingNextPage: false,
		isRefreshing: false,
		nextPageFailed: false,
		removedTrackPending: null,
		revision: 0,
		totalTrackCount: null,
		tracks: [],
	};

	onCreate(): void {
		this.activeTransport = this.viewModel.transport;
		backNavRouter.registerPage(this.navigationController);
		this.registerDisposable(() => backNavRouter.unregisterPage(this.navigationController));
		this.registerDisposable(() => this.headerCollapse.reset());
		const headerSectionId = headerStore.pushDetailSection(HeaderTabs.playlists);
		this.registerDisposable(() => headerStore.clearDetailSection(headerSectionId));
		this.navigationController.addPageVisibilityObserver((visibility) => {
			if (visibility === INavigatorPageVisibility.VISIBLE) {
				this.navigationController.disableDismissalGesture()();
			}
		});

		this.registerDisposable(
			this.viewModel.downloadService.subscribe(() => {
				this.syncDownloadState();
			}),
		);
		this.registerDisposable(this.viewModel.preferences.subscribe(this.bump));
		this.registerDisposable(this.playlistFlow.cancel);
		this.registerDisposable(this.viewModel.networkStatus.subscribe(this.bump));
		this.registerDisposable(appServices.subscribe(this.handleServicesChange));
		this.registerDisposable(() => this.cancelInFlightReads());
		this.syncDownloadState();
		this.seedFromCache();
		this.resetAndLoadPlaylistData();
	}

	onRender(): void {
		const { downloadState, isLoading, isLoadingNextPage, nextPageFailed, totalTrackCount, tracks } =
			this.state;
		const downloadEnabled = !(
			this.viewModel.preferences.downloadOnWifiOnly &&
			this.viewModel.networkStatus.getTransport() === 'cellular'
		);
		// self-heal: a playlist pushed without imageUrl gets the fetched one merged in for the header
		const playlist = this.resolvedPlaylist();

		const { entries, totalDuration } = this.getDerivedTracks(tracks);

		<layout accessibilityLabel='playlist-view' style={styles.root}>
			<ErrorBoundary resetKey={this.viewModel.playlist.id}>
				<view accessibilityId='playlist-view' style={styles.fullScreen}>
					<RefreshableScroll
						accessibilityId='playlist'
						isRefreshing={this.state.isRefreshing}
						onContentSizeChange={this.handleContentSizeChange}
						onRefresh={this.handleRefresh}
						onScroll={this.handleScroll}
						scrollRef={this.scrollRef}
						style={styles.scroll}
					>
						<DetailHeader
							animationsEnabled={this.viewModel.preferences.animationsEnabled}
							artworkCategory='playlist_image'
							artworkId={playlist.id}
							artworkSource={playlist.imageUrl ?? null}
							downloadEnabled={downloadEnabled}
							downloadState={downloadState}
							fallbackText={playlist.name}
							modalSlot={this.viewModel.modalSlot}
							onAddToQueue={tracks.length > 0 ? this.handleHeaderAddToQueueTap : undefined}
							onArtworkLongPress={this.handleArtworkLongPress}
							onDownload={this.handleDownloadTap}
							onPlay={tracks.length > 0 ? this.handleHeaderPlayTap : undefined}
							onRemoveDownload={this.handleRemoveDownloadTap}
							onShuffle={tracks.length > 0 ? this.handleHeaderShuffleTap : undefined}
							subheaderLineOneLeft={
								totalTrackCount != null
									? `${totalTrackCount} tracks`
									: tracks.length > 0
										? `${tracks.length} tracks`
										: null
							}
							subheaderLineOneRight={tracks.length > 0 ? formatDuration(totalDuration) : null}
							toastService={this.viewModel.toastService}
						/>
						{isLoading ? (
							<LoadingView />
						) : (
							<TrackList
								animationsEnabled={this.viewModel.preferences.animationsEnabled}
								dragScroller={this.dragAutoScroller}
								onTrackLongPress={this.handleTrackLongPress}
								onTrackReorder={this.handleTrackReorder}
								onTrackSwipeRemove={this.handleTrackSwipeRemove}
								onTrackTap={this.handleTrackTap}
								rowIdentityPrefix='playlist-track-'
								showDragHandles={true}
								tracks={entries}
							/>
						)}
						{!isLoading && this.hasMoreTracks && !nextPageFailed && (
							<view
								accessibilityId='playlist-load-more-trigger'
								accessibilityLabel='playlist-load-more-trigger'
								onVisibilityChanged={this.handleLoadMoreTriggerVisibility}
								style={styles.loadMoreTrigger}
							/>
						)}
						{isLoadingNextPage && <label style={styles.loadMoreLabel} value={Strings.loading()} />}
						{nextPageFailed && (
							<view
								accessibilityId='playlist-load-more-retry'
								accessibilityLabel='playlist-load-more-retry'
								onTap={this.retryLoadMore}
								style={styles.loadMoreRetryContainer}
							>
								<label
									numberOfLines={0}
									style={styles.loadMoreRetryLabel}
									value={Strings.failedToLoadMore()}
								/>
							</view>
						)}
					</RefreshableScroll>
				</view>
			</ErrorBoundary>
		</layout>;
	}

	onViewModelUpdate(prevViewModel?: PlaylistViewModel): void {
		if (!prevViewModel) {
			return;
		}

		if (this.viewModel.playlist.id !== prevViewModel.playlist.id) {
			this.resetAndLoadPlaylistData();
		}
	}

	private activeTransport!: Transport;
	private cachedDerivedTracks: DerivedTracks = {
		entries: [],
		totalDuration: 0,
	};
	private cachedDerivedTracksSource: Array<Track> | null = null;
	private currentPage = 0;
	private hasMoreTracks = true;
	private loadGeneration = 0;
	private playlistFlow = new CancelableController(() => this.isDestroyed());
	private isLoadingPage = false;
	private inFlightPageRead?: CancelablePromise<PlaylistTracksPage>;
	private inFlightHydrateRead?: CancelablePromise<Playlist | null>;
	private scrollRef = new ElementRef();
	private dragAutoScroller = new ScrollDragAutoScroller(this.scrollRef);
	private headerCollapse = new HeaderCollapse(headerStore);
	private triggeredAutoLoadForTrackCount: number | null = null;

	private bump = (): void => {
		this.setState({
			revision: this.state.revision + 1,
		});
	};

	private cancelInFlightReads(): void {
		this.inFlightPageRead?.cancel?.();
		this.inFlightPageRead = undefined;
		this.inFlightHydrateRead?.cancel?.();
		this.inFlightHydrateRead = undefined;
	}

	private getDerivedTracks(tracks: Array<Track>): DerivedTracks {
		if (tracks !== this.cachedDerivedTracksSource) {
			this.cachedDerivedTracksSource = tracks;
			this.cachedDerivedTracks = deriveTracks(tracks);
		}

		return this.cachedDerivedTracks;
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
			transport: this.activeTransport,
			viewCache: this.viewModel.viewCache,
		};
	}

	private handleTrackLongPress = (track: Track): void => {
		const { playbackStore } = this.viewModel;
		const transport = this.activeTransport;
		const { animationsEnabled, gridColumns } = this.viewModel.preferences;
		const modalSlot = this.viewModel.modalSlot;

		openTrackContextMenu(track, modalSlot, {
			animationsEnabled,
			gridColumns,
			logoColorCheckService: this.viewModel.logoColorCheckService,
			lyricsService: this.viewModel.lyricsService,
			onAlbumTap: track.albumId
				? () => {
						const album: Album = {
							artistId: track.artistId ?? '',
							artistName: track.artistName ?? '',
							id: track.albumId as string,
							imageUrl: track.albumImageUrl,
							name: track.albumName ?? '',
						};
						pushAlbum(this.navigationController, this.detailDeps(), album);
					}
				: undefined,
			onArtistTap: (artist) => this.viewModel.onNavigateToArtist(artist.id),
			onDismiss: () => {},
			onPlaylistCreated: (playlist) => {
				pushPlaylist(this.navigationController, this.detailDeps(), playlist);
			},
			playbackStore,
			playlistId: this.viewModel.playlist.id,
			toastService: this.viewModel.toastService,
			transport,
		});
	};

	private closeModalSlot = (): void => {
		const modalSlot = this.viewModel.modalSlot;
		closeSlot(modalSlot);
	};

	handleTrackReorder = (fromEntryIndex: number, toEntryIndex: number): void => {
		const { playlist, playlistEditService } = this.viewModel;
		const transport = this.activeTransport;
		const prevTracks = this.state.tracks;

		const tracks = [
			...prevTracks,
		];
		const [movedTrack] = tracks.splice(fromEntryIndex, 1);
		tracks.splice(toEntryIndex, 0, movedTrack);

		this.setState({
			tracks,
		});

		if (!movedTrack.playlistItemId) {
			console.warn('[playlist] missing playlistItemId on move, aborting reorder');
			this.setState({
				tracks: prevTracks,
			});
			return;
		}

		void playlistEditService
			.execute(
				{
					playlistId: playlist.id,
					playlistName: playlist.name,
					toIndex: toEntryIndex,
					trackId: movedTrack.playlistItemId,
					type: 'move',
				},
				transport,
			)
			.then((result) => {
				if (result) {
					this.setState({
						tracks: prevTracks,
					});
					this.showEditErrorModal(result.type, result.playlistName, result.error);
				}
			});
	};

	private handleTrackSwipeRemove = (_trackId: string, entryIndex: number): void => {
		const trackToRemove = this.state.tracks[entryIndex];
		if (!trackToRemove?.playlistItemId) {
			console.warn('[playlist] missing playlistItemId on remove, aborting');
			return;
		}
		const tracks = [
			...this.state.tracks,
		];
		const [removedTrack] = tracks.splice(entryIndex, 1);

		this.setState({
			removedTrackPending: {
				index: entryIndex,
				track: removedTrack,
			},
			tracks,
		});

		this.viewModel.modalSlot?.slotted(() => {
			<Modal
				animationsEnabled={this.viewModel.preferences.animationsEnabled}
				body={Strings.removeFromPlaylistBody(removedTrack.name)}
				cancelAccessibilityId='playlist-remove-cancel'
				confirmAccessibilityId='playlist-remove-confirm'
				modalAccessibilityId='playlist-remove-modal'
				onClose={this.handleCancelRemoveFromPlaylist}
				onConfirm={this.handleConfirmRemoveFromPlaylistTap}
				title={Strings.removeFromPlaylistTitle()}
			/>;
		});
	};

	private handleConfirmRemoveFromPlaylistTap = (): void => {
		const { playlist, playlistEditService } = this.viewModel;
		const trackId = this.state.removedTrackPending?.track.playlistItemId;
		if (!trackId) return;

		const { removedTrackPending } = this.state;

		closeSlot(this.viewModel.modalSlot);
		this.setState({
			removedTrackPending: null,
		});
		void playlistEditService
			.execute(
				{
					playlistId: playlist.id,
					playlistName: playlist.name,
					trackId,
					type: 'remove',
				},
				this.activeTransport,
			)
			.then((result) => {
				if (result) {
					if (removedTrackPending) {
						const tracks = [
							...this.state.tracks,
						];
						tracks.splice(removedTrackPending.index, 0, removedTrackPending.track);
						this.setState({
							tracks,
						});
					}
					this.showEditErrorModal(result.type, result.playlistName, result.error);
				}
			});
	};

	private showEditErrorModal(operation: string, playlistName: string, errorMessage: string): void {
		this.viewModel.modalSlot?.slotted(() => {
			<Modal
				body={Strings.playlistEditErrorBody(operation, playlistName, errorMessage)}
				onClose={this.closeModalSlot}
				title={Strings.playlistEditErrorTitle()}
			/>;
		});
	}

	private handleCancelRemoveFromPlaylist = (): void => {
		const { removedTrackPending } = this.state;
		closeSlot(this.viewModel.modalSlot);

		if (!removedTrackPending) return;

		const tracks = [
			...this.state.tracks,
		];
		tracks.splice(removedTrackPending.index, 0, removedTrackPending.track);

		this.setState({
			removedTrackPending: null,
			tracks,
		});
	};

	private handleArtworkLongPress = (): void => {
		const { modalSlot, pinnedItemsStore, playbackStore, toastService } = this.viewModel;
		const card: CardContextMenuCard = {
			kind: 'playlist',
			playlist: this.resolvedPlaylist(),
		};
		const id = pinnedItemId(card);

		openCardContextMenu(modalSlot, {
			animationsEnabled: this.viewModel.preferences.animationsEnabled,
			card,
			gridColumns: this.viewModel.preferences.gridColumns,
			isPinned: pinnedItemsStore?.isPinned(card.kind, id) ?? false,
			logoColorCheckService: this.viewModel.logoColorCheckService,
			onDismiss: () => {},
			onPin: () => {
				void pinnedItemsStore?.pin(card);
			},
			onPlaylistCreated: (playlist) => {
				pushPlaylist(this.navigationController, this.detailDeps(), playlist);
			},
			onUnpin: () => {
				void pinnedItemsStore?.unpin(card.kind, id);
			},
			playbackStore,
			playlistFlow: this.playlistFlow,
			toastService,
			transport: this.activeTransport,
		});
	};

	private handleDownloadTap = (): void => {
		const { downloadService, playlist } = this.viewModel;
		const transport = this.activeTransport;
		downloadService.beginDownloadRequest('playlist', playlist.id);
		fireAndForget(
			'playlist-download',
			readAllPages(this.trackSource(), TRACK_PAGE_SIZE)
				.then((allTracks) =>
					resolveDownloadTracks(transport, allTracks, {
						resolveMissingLogos: true,
					}),
				)
				.then(
					({ albums, artists, resolvedGenres, tracks }) => {
						if (tracks.length === 0) {
							downloadService.cancelDownloadRequest('playlist', playlist.id);
							return;
						}
						downloadService.downloadPlaylist({
							albums,
							artists,
							playlist,
							resolvedGenres,
							tracks,
						});
					},
					() => downloadService.cancelDownloadRequest('playlist', playlist.id),
				),
		);
	};

	private handleHeaderAddToQueueTap = async (): Promise<void> => {
		const tracks = await readAllPages(this.trackSource(), TRACK_PAGE_SIZE);
		this.viewModel.playbackStore.addToQueue(
			tracks,
			tracks.map(() => this.viewModel.playlist.id),
		);
	};

	// play and shuffle read from the transport, not state.tracks: how much of the playlist has
	// been paged in must not decide how much of it plays
	private handleHeaderPlayTap = (): void => {
		startPagedPlayback(this.viewModel.playbackStore, this.trackSource(), TRACK_PAGE_SIZE);
	};

	private handleHeaderShuffleTap = (): void => {
		startPagedPlayback(
			this.viewModel.playbackStore,
			this.trackSource({
				sort: 'random',
			}),
			TRACK_PAGE_SIZE,
		);
	};

	// paging hangs off visibility, not layout: a layout edge only arrives when the trigger's frame
	// changes, which made paging depend on the view re-rendering for unrelated reasons
	private handleLoadMoreTriggerVisibility = (isVisible: boolean): void => {
		if (!isVisible) {
			return;
		}

		if (
			this.isLoadingPage ||
			this.state.nextPageFailed ||
			!this.hasMoreTracks ||
			this.state.isLoading
		) {
			return;
		}

		if (this.triggeredAutoLoadForTrackCount === this.state.tracks.length) {
			return;
		}

		this.triggeredAutoLoadForTrackCount = this.state.tracks.length;
		void this.loadNextPage();
	};

	private handleRemoveDownloadTap = (): void => {
		this.viewModel.downloadService.removePlaylistDownload(this.viewModel.playlist.id);
	};

	private handleTrackTap = (trackId: string): void => {
		const { playbackStore } = this.viewModel;
		const { tracks } = this.state;
		const trackIndex = tracks.findIndex((track) => track.id === trackId);
		if (trackIndex < 0) {
			return;
		}

		playbackStore.playTracks(
			tracks,
			trackIndex,
			tracks.map(() => this.viewModel.playlist.id),
		);
	};

	private resetAndLoadPlaylistData(): void {
		this.loadGeneration += 1;
		this.cancelInFlightReads();
		this.currentPage = 0;
		this.hasMoreTracks = true;
		this.isLoadingPage = false;
		this.triggeredAutoLoadForTrackCount = null;
		this.setState({
			nextPageFailed: false,
		});
		// keep any seeded/previous tracks visible during a revalidate; only blank to the spinner cold
		if (this.state.tracks.length === 0) {
			this.setState({
				hydratedPlaylist: null,
				isLoading: true,
				totalTrackCount: null,
				tracks: [],
			});
		}
		void this.loadNextPage(this.loadGeneration);
		void this.hydratePlaylistIfNeeded(this.loadGeneration);
	}

	private cacheKey(): string {
		return `playlist:${this.viewModel.playlist.id}`;
	}

	private handleRefresh = (): void => {
		if (this.state.isRefreshing) {
			return;
		}
		this.viewModel.viewCache.invalidate(this.cacheKey());
		this.setState({
			isRefreshing: true,
		});
		this.resetAndLoadPlaylistData();
	};

	private handleContentSizeChange = (size: ContentSizeChangeEvent): void => {
		this.dragAutoScroller.setContentHeight(size.height);
	};

	private handleScroll = (y: number): void => {
		this.dragAutoScroller.setOffset(y);
		this.headerCollapse.handleScroll(y);
	};

	private handleServicesChange = (): void => {
		const transport = appServices.get()?.transport;
		if (transport === undefined || transport === this.activeTransport) {
			return;
		}
		this.activeTransport = transport;
		this.resetAndLoadPlaylistData();
	};

	private resolvedPlaylist(): Playlist {
		return {
			...this.viewModel.playlist,
			...(this.state.hydratedPlaylist ?? {}),
		};
	}

	private seedFromCache(): void {
		const cached = this.viewModel.viewCache.get<PlaylistCachePayload>(this.cacheKey());
		if (cached) {
			this.setState({
				...cached,
				isLoading: false,
			});
			return;
		}
		void this.viewModel.viewCache.load<PlaylistCachePayload>(this.cacheKey()).then((disk) => {
			if (disk && !this.isDestroyed() && this.state.tracks.length === 0) {
				this.setState({
					...disk,
					isLoading: false,
				});
			}
		});
	}

	private async hydratePlaylistIfNeeded(generation: number): Promise<void> {
		const { playlist } = this.viewModel;
		const transport = this.activeTransport;
		if (playlist.imageUrl) {
			return;
		}
		let fetched: Playlist | null = null;
		try {
			const hydrateRead = transport.getPlaylist(playlist.id);
			this.inFlightHydrateRead = hydrateRead;
			fetched = await hydrateRead;
		} catch {
			return;
		}
		if (this.isDestroyed() || generation !== this.loadGeneration || !fetched) {
			return;
		}
		this.inFlightHydrateRead = undefined;
		this.setState({
			hydratedPlaylist: fetched,
		});
	}

	private syncDownloadState(): void {
		this.setState({
			downloadState: this.viewModel.downloadService.getPlaylistDownloadState(
				this.viewModel.playlist.id,
			),
		});
	}

	private async loadNextPage(generation = this.loadGeneration): Promise<void> {
		if (generation !== this.loadGeneration) {
			return;
		}

		if (this.isDestroyed() || this.isLoadingPage || !this.hasMoreTracks) {
			return;
		}

		const nextPage = this.currentPage + 1;
		const isFirstPage = nextPage === 1;
		this.isLoadingPage = true;
		if (!isFirstPage) {
			this.setState({
				isLoadingNextPage: true,
				nextPageFailed: false,
			});
		}

		try {
			const pageRead = this.fetchPage(nextPage);
			this.inFlightPageRead = pageRead;
			const result = await pageRead;
			if (this.isDestroyed() || generation !== this.loadGeneration) return;
			this.inFlightPageRead = undefined;

			const tracks = isFirstPage
				? result.items
				: [
						...this.state.tracks,
						...result.items,
					];

			this.currentPage = nextPage;
			this.hasMoreTracks = result.hasMore;
			this.isLoadingPage = false;

			const totalTrackCount = isFirstPage
				? (result.totalCount ?? tracks.length)
				: this.state.totalTrackCount;
			if (isFirstPage) {
				this.viewModel.viewCache.store(this.cacheKey(), {
					hydratedPlaylist: this.state.hydratedPlaylist,
					totalTrackCount,
					tracks,
				});
			}
			this.setState({
				isLoading: false,
				isLoadingNextPage: false,
				isRefreshing: false,
				nextPageFailed: false,
				totalTrackCount,
				tracks,
			});
			this.viewModel.paletteQueue.enqueuePlaylistTracks(result.items);
		} catch {
			if (this.isDestroyed() || generation !== this.loadGeneration) return;
			this.isLoadingPage = false;
			this.setState({
				isLoading: false,
				isLoadingNextPage: false,
				isRefreshing: false,
				nextPageFailed: true,
			});
		}
	}

	private retryLoadMore = (): void => {
		this.triggeredAutoLoadForTrackCount = null;
		void this.loadNextPage();
	};

	private fetchPage(page: number): CancelablePromise<PlaylistTracksPage> {
		const { playlist } = this.viewModel;
		const transport = this.activeTransport;
		return transport.getTracksByPlaylist(playlist.id, page, TRACK_PAGE_SIZE);
	}

	private trackSource(options?: { sort?: TrackPageSort }): TrackSource {
		const { playlist } = this.viewModel;
		const transport = this.activeTransport;
		return (page, pageSize) => transport.getTracksByPlaylist(playlist.id, page, pageSize, options);
	}
}

const styles = {
	fullScreen: new Style<View>({
		height: '100%',
		position: 'relative',
		width: '100%',
	}),
	loadMoreLabel: new Style<Label>({
		...theme.text.sub,
		marginTop: theme.scale(12),
		textAlign: 'center',
	}),
	loadMoreRetryContainer: new Style<Layout>({
		alignItems: 'center',
		marginTop: theme.scale(12),
		paddingBottom: theme.scale(8),
		paddingTop: theme.scale(8),
	}),
	loadMoreRetryLabel: new Style<Label>({
		...theme.text.main,
		textAlign: 'center',
	}),
	loadMoreTrigger: new Style<View>({
		height: 1,
		width: '100%',
	}),
	root: new Style<Layout>({
		flexGrow: 1,
		width: '100%',
	}),
	scroll: new Style<ScrollView>({
		backgroundColor: theme.colors.bg,
		flexGrow: 1,
		padding: theme.scale(8),
		paddingBottom: theme.padding.scrollBottom,
		paddingTop: theme.padding.scrollHeader(true),
		width: '100%',
	}),
};

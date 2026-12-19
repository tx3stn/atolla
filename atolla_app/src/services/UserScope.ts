import type { ImageCategory } from 'atolla_core/src/services/ImageCache';
import type { KeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import type { Transport } from 'atolla_core/src/transports/Transport';
import { fireAndForget } from 'atolla_core/src/utils/Async';
import type { DownloadService } from 'atolla_player/src/services/DownloadService';
import { parseNativePendingScrobbles } from 'atolla_player/src/services/NativeAudioPlaybackEventSync';
import type { PlaylistCreateService } from 'atolla_player/src/services/PlaylistCreateService';
import type { PlaylistEditService } from 'atolla_player/src/services/PlaylistEditService';
import { ScrobbleService } from 'atolla_player/src/services/ScrobbleService';
import type { PlaybackStore } from 'atolla_player/src/stores/Playback';
import { RecentlyPlayedStore } from 'atolla_player/src/stores/RecentlyPlayed';
import { PersistentStore } from 'persistence/src/PersistentStore';
import { setAtollaImageCachedObserver } from '../ImageLoaderBootstrap';
import type { AtollaStatsConnection } from '../integrations/atolla-stats/Connection';
import type { IntegrationTransports } from '../integrations/Integrations';
import type { ConnectionMode } from '../models/App';
import { LyricsStore } from '../stores/LyricsStore';
import { PaletteStore } from '../stores/PaletteStore';
import { PinnedItemsStore } from '../stores/PinnedItems';
import { SearchStore } from '../stores/Search';
import {
	ackAtollaScrobble,
	getAtollaAudioPlaybackCurrentTrackId,
	getAtollaAudioPlaybackIsActive,
	getAtollaAudioPlaybackPositionMs,
	readAtollaPendingScrobbles,
} from '../TrackPlaybackNative';
import {
	clearAtollaWaveforms,
	getAtollaWaveformCountAsync,
	hasAtollaWaveform,
	migrateAtollaWaveformsAsync,
} from '../WaveformNative';
import { ArtworkPaletteService } from './ArtworkPaletteService';
import type { AssetCache } from './AssetCache';
import { LyricsService } from './LyricsService';
import { OnThisDayService } from './OnThisDayService';
import { PaletteGenerationQueue } from './PaletteGenerationQueue';
import type { PlaybackOrchestrator } from './PlaybackOrchestrator';
import { RecentlyAddedService } from './RecentlyAddedService';
import { ReconnectSyncCoordinator } from './ReconnectSyncCoordinator';
import { VIEW_CACHE_MAX_BYTES, VIEW_CACHE_MAX_ENTRIES, ViewCache } from './ViewCache';
import { WaveformGenerationQueue } from './WaveformGenerationQueue';
import { migrateWaveformRecords } from './WaveformMigration';
import { WaveformRenderCache } from './WaveformRenderCache';
import { WaveformService } from './WaveformService';

export interface UserScopeDeps {
	assetCache: AssetCache;
	atollaStats: AtollaStatsConnection;
	downloadService: DownloadService;
	getConnectionMode(): ConnectionMode;
	getIntegrations(): IntegrationTransports;
	getTransport(): Transport;
	playbackOrchestrator: PlaybackOrchestrator;
	playbackStore: PlaybackStore;
	playlistCreateService: PlaylistCreateService;
	playlistEditService: PlaylistEditService;
	requestRerender(): void;
}

// Owns the per-user data layer: every service scoped to the active user (search history, palettes,
// waveforms, scrobbles, recently-played, home caches, now-playing queue) plus the reconnect
// coordinator. activate(userId) rebuilds them and wires them into the app-global playback services.
export class UserScope {
	private activeUserId: string | null = null;
	private lyricsService!: LyricsService;
	private onThisDayService?: OnThisDayService;
	private paletteQueue!: PaletteGenerationQueue;
	private paletteService!: ArtworkPaletteService;
	private pinnedItemsStore?: PinnedItemsStore;
	private reconnectSync?: ReconnectSyncCoordinator;
	private recentlyAddedService?: RecentlyAddedService;
	private searchStore!: SearchStore;
	private viewCache!: ViewCache;

	constructor(private readonly deps: UserScopeDeps) {}

	activate(userId: string): void {
		if (userId === this.activeUserId) {
			return;
		}
		this.activeUserId = userId;

		this.searchStore = new SearchStore(
			new PersistentStore(`atolla/user/${userId}/search_history`, {
				deviceGlobal: true,
			}),
		);
		const recentlyPlayed = new RecentlyPlayedStore(
			new PersistentStore(`atolla/user/${userId}/recently_played`, {
				deviceGlobal: true,
			}),
		);
		const nowPlayingQueueStore: KeyValueStore = new PersistentStore(
			`atolla/user/${userId}/now_playing_queue`,
			{
				deviceGlobal: true,
			},
		);
		// its own store, not another key in the queue's: PersistentStore rewrites its whole archive on
		// every save, so a shared store would rewrite all 100 tracks for one number every 5s
		const nowPlayingProgressStore: KeyValueStore = new PersistentStore(
			`atolla/user/${userId}/now_playing_progress`,
			{
				deviceGlobal: true,
			},
		);
		void this.deps.playbackStore.setPersistence({
			currentNativeTrack: () => {
				try {
					const trackId = getAtollaAudioPlaybackCurrentTrackId();
					if (!trackId) return null;
					return {
						positionSeconds: Math.max(0, getAtollaAudioPlaybackPositionMs() / 1000),
						trackId,
					};
				} catch {
					return null;
				}
			},
			isPlaying: () => {
				try {
					return getAtollaAudioPlaybackIsActive();
				} catch {
					return false;
				}
			},
			progress: nowPlayingProgressStore,
			queue: nowPlayingQueueStore,
		});
		const homeAlbumsStore: KeyValueStore = new PersistentStore(`atolla/user/${userId}/home`, {
			deviceGlobal: true,
		});
		void (
			homeAlbumsStore as {
				remove?(key: string): Promise<void>;
			}
		)
			.remove?.('albums_v1')
			.catch(() => {});
		this.onThisDayService = new OnThisDayService(homeAlbumsStore);
		this.recentlyAddedService = new RecentlyAddedService(homeAlbumsStore);
		void this.onThisDayService.ensureLoaded();
		this.pinnedItemsStore = new PinnedItemsStore(
			new PersistentStore(`atolla/user/${userId}/pinned_items`, {
				deviceGlobal: true,
			}),
		);
		void this.pinnedItemsStore.ensureLoaded();
		this.viewCache = new ViewCache({
			connectionMode: () => this.deps.getConnectionMode(),
			disk: new PersistentStore(`atolla/user/${userId}/view`, {
				deviceGlobal: true,
				maxWeight: VIEW_CACHE_MAX_BYTES,
			}),
			maxEntries: VIEW_CACHE_MAX_ENTRIES,
		});
		this.paletteService = new ArtworkPaletteService(
			new PaletteStore(
				new PersistentStore(`atolla/user/${userId}/artwork_palettes`, {
					deviceGlobal: true,
				}),
			),
		);
		this.paletteQueue = new PaletteGenerationQueue(this.paletteService);
		this.lyricsService = new LyricsService({
			getTransport: () => this.deps.getTransport(),
			store: new LyricsStore(
				new PersistentStore(`atolla/user/${userId}/lyrics`, {
					deviceGlobal: true,
				}),
			),
		});
		// the pending-scrobble queue is owned and persisted by the native engine (device-global,
		// kill-safe), so it is not per-user here; JS only delivers under whoever is online
		const scrobble = new ScrobbleService({
			deliverScrobble: (trackId, playedAtIso) =>
				this.deps.getTransport().scrobbleTrackPlayed(trackId, playedAtIso),
			queue: {
				ack: (line) => ackAtollaScrobble(line),
				read: () => parseNativePendingScrobbles(readAtollaPendingScrobbles()),
			},
			reportPlay: (trackId, startedAtIso, playDurationSeconds) =>
				this.deps
					.getIntegrations()
					.playbackReporting?.reportPlay(trackId, startedAtIso, playDurationSeconds) ??
				Promise.resolve(),
			submitListen: (entry) => this.deps.atollaStats.submitListen(entry),
		});
		const waveformService = new WaveformService({
			clear: clearAtollaWaveforms,
			count: () => new Promise((resolve) => getAtollaWaveformCountAsync(resolve)),
			has: hasAtollaWaveform,
		});
		const waveformRenderCache = new WaveformRenderCache();
		const waveformQueue = new WaveformGenerationQueue(waveformService, () =>
			this.deps.playbackOrchestrator.handleWaveformQueueIdle(),
		);
		this.deps.playbackOrchestrator.setUserServices({
			disposeWaveformQueue: () => waveformQueue.dispose(),
			enqueueWaveform: (trackId, audioPath) => waveformQueue.enqueue(trackId, audioPath),
			isWaveformQueueIdle: () => waveformQueue.isIdle(),
			paletteQueue: this.paletteQueue,
			paletteService: this.paletteService,
			recentlyPlayed,
			reorderWaveformQueue: (trackIds) => waveformQueue.reorderToMatch(trackIds),
			scrobble,
			waveformRenderCache,
			waveformService,
		});
		this.reconnectSync = new ReconnectSyncCoordinator({
			downloadService: this.deps.downloadService,
			playlistCreateService: this.deps.playlistCreateService,
			playlistEditService: this.deps.playlistEditService,
			scrobbleService: scrobble,
		});
		try {
			setAtollaImageCachedObserver((identity, category) => {
				this.deps.assetCache.resolveCachedImageWaiters(identity, category as ImageCategory);
			});
		} catch {
			// observer bridge unavailable on non-Android targets
		}
		// on the login path activate() runs after the home view has already mounted with these
		// services undefined, so re-render to flow the newly created services into the view models
		this.deps.requestRerender();
	}

	dispose(): void {
		this.paletteQueue?.dispose();
	}

	getLyricsService(): LyricsService {
		return this.lyricsService;
	}

	getOnThisDayService(): OnThisDayService | undefined {
		return this.onThisDayService;
	}

	getPaletteQueue(): PaletteGenerationQueue {
		return this.paletteQueue;
	}

	getPaletteService(): ArtworkPaletteService {
		return this.paletteService;
	}

	getPinnedItemsStore(): PinnedItemsStore | undefined {
		return this.pinnedItemsStore;
	}

	getReconnectSync(): ReconnectSyncCoordinator | undefined {
		return this.reconnectSync;
	}

	getRecentlyAddedService(): RecentlyAddedService | undefined {
		return this.recentlyAddedService;
	}

	getSearchStore(): SearchStore {
		return this.searchStore;
	}

	getViewCache(): ViewCache {
		return this.viewCache;
	}

	// TODO(waveform-migration): remove once it's been long enough that all uses of old waveform cache have been replaced
	migrateWaveforms(): void {
		if (this.activeUserId === null) return;
		fireAndForget(
			'waveformMigration',
			migrateWaveformRecords(
				new PersistentStore(`atolla/user/${this.activeUserId}/waveform_data`, {
					deviceGlobal: true,
				}),
				(recordsJson) =>
					new Promise((resolve) => migrateAtollaWaveformsAsync(recordsJson, resolve)),
			),
		);
	}
}

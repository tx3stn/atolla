import Strings from 'atolla_app/src/Strings';
import { DEFAULT_LANGUAGE, type LanguageCode } from 'atolla_core/src/Language';
import { applyLanguage } from 'atolla_core/src/Localization';
import { AuthErrors } from 'atolla_core/src/services/AuthErrors';
import {
	configureAlbumArtMaxDimension,
	configureImageSourcesOffline,
} from 'atolla_core/src/services/ImageSource';
import { getLogger, Logger } from 'atolla_core/src/services/Logger';
import { fireAndForget } from 'atolla_core/src/utils/Async';
import type { InternalError } from 'atolla_core/src/utils/Errors';
import { JellyfinAuthService } from 'atolla_jellyfin/src/services/JellyfinAuthService';
import { InMemoryAuthStore, JellyfinAuthStore } from 'atolla_jellyfin/src/stores/JellyfinAuthStore';
import { DownloadService } from 'atolla_player/src/services/DownloadService';
import { DownloadSyncService } from 'atolla_player/src/services/DownloadSyncService';
import { PlaylistCreateService } from 'atolla_player/src/services/PlaylistCreateService';
import {
	type PlaylistEditError,
	PlaylistEditService,
} from 'atolla_player/src/services/PlaylistEditService';
import { PlaybackStore } from 'atolla_player/src/stores/Playback';
import type { ControllerCrypto } from 'atolla_sync/src/api/ControllerCrypto';
import type { MediaServer } from 'atolla_sync/src/api/generated';
import { PlayerClient } from 'atolla_sync/src/api/PlayerClient';
import { SpeakerSigner } from 'atolla_sync/src/api/SpeakerSigner';
import { Lazy } from 'foundation/src/Lazy';
import { PersistentStore } from 'persistence/src/PersistentStore';
import { StatefulComponent } from 'valdi_core/src/Component';
import { Device } from 'valdi_core/src/Device';
import { DetachedSlot } from 'valdi_core/src/slot/DetachedSlot';
import { DetachedSlotRenderer } from 'valdi_core/src/slot/DetachedSlotRenderer';
import { HTTPClient } from 'valdi_http/src/HTTPClient';
import type { IWorkerServiceClient } from 'worker/src/IWorkerService';
import { startWorkerService } from 'worker/src/WorkerService';
import { AuthedApp } from './AuthedApp';
import {
	finishPairing,
	seal,
	signRequest,
	startPairing,
	unseal,
	verifyStaleRefusal,
} from './ControllerCryptoNative';
import type { DevTools } from './dev/DevTools';
import type { FeatureFlags } from './FeatureFlags';
import { ensureAtollaHapticsBootstrap } from './HapticsBootstrap';
import {
	ensureAtollaImageLoaderBootstrap,
	resolveAtollaCachedImage,
	setAtollaImageLoaderAuthHeader,
	setAtollaImageLoaderDiskCacheMaxBytes,
} from './ImageLoaderBootstrap';
import { AtollaStatsClient } from './integrations/atolla-stats/Client';
import { AtollaStatsConnection } from './integrations/atolla-stats/Connection';
import { AudioMuseClient } from './integrations/audiomuse/Client';
import { AudioMuseConnection } from './integrations/audiomuse/Connection';
import { IntegrationErrors } from './integrations/IntegrationErrors';
import { Integrations } from './integrations/Integrations';
import { LidarrClient } from './integrations/lidarr/Client';
import { LidarrConnection } from './integrations/lidarr/Connection';
import { UpcomingService } from './integrations/lidarr/UpcomingService';
import { PlaybackReportingClient } from './integrations/playback-reporting/Client';
import { PlaybackReportingConnection } from './integrations/playback-reporting/Connection';
import { reportAtollaFullyDrawn } from './LaunchNative';
import { clearAtollaLog, shareAtollaLog, writeAtollaLog } from './LoggerNative';
import { type ConnectionMode, ConnectionModes } from './models/App';
import type { Player } from './models/Player';
import {
	clearAtollaNetworkStatusObserver,
	getAtollaNetworkStatus,
	setAtollaNetworkStatusObserver,
} from './NetworkReachabilityNative';
import { ensureAtollaOverlayHostBootstrap } from './OverlayHostBootstrap';
import { appServices } from './services/AppServices';
import { AssetCache } from './services/AssetCache';
import { Connectivity } from './services/Connectivity';
import {
	DownloadNativeWorkerEntryPoint,
	type IDownloadNativeWorker,
} from './services/DownloadNativeWorker';
import { MediaUploaderNativeAdapter } from './services/MediaUploaderNativeAdapter';
import { isUnauthorizedCacheError } from './services/NativeCacheResult';
import { NetworkStatus } from './services/NetworkStatus';
import { PlaybackOrchestrator } from './services/PlaybackOrchestrator';
import { mintPlayerCredential } from './services/PlayerCredential';
import { PlayerErrors } from './services/PlayerErrors';
import { syncToastText } from './services/ReconnectSyncCoordinator';
import { SessionController } from './services/SessionController';
import { SessionManager } from './services/SessionManager';
import { SpeakerOutput } from './services/SpeakerOutput';
import { TimedTransport } from './services/TimedTransport';
import { ToastService, ToastTypes } from './services/ToastService';
import { TrackPlaybackNotificationAdapter } from './services/TrackPlaybackNotificationAdapter';
import { TrackSourceNativeAdapter } from './services/TrackSourceNativeAdapter';
import { UserScope } from './services/UserScope';
import { appShellStore } from './stores/AppShell';
import { BarColorStore } from './stores/BarColor';
import { PlayersStore } from './stores/Players';
import { Preferences } from './stores/Preferences';
import {
	getAtollaDeviceUserScopeKey,
	getAtollaDownloadedCacheTotalSizeBytes,
	getAtollaDownloadedTrackFileUrl,
	setAtollaTrackCacheMaxTracks,
	setAtollaTrackPlaybackAuthHeader,
} from './TrackPlaybackNative';
import { theme } from './theme';
import { BootSplash } from './ui/components/BootSplash';
import { EXPANDED_ARTWORK_SIZE } from './ui/components/NowPlayingSurface';
import { Toast } from './ui/components/Toast';
import { closeSlot, EMPTY_SLOT_RENDERER } from './ui/flows/ModalSlotFlow';
import { Modal } from './ui/modals/Modal';
import { SessionExpiredModal } from './ui/modals/SessionExpiredModal';
import { ConnectionView } from './ui/views/ConnectionView';
import { deriveAlbumArtMaxDimension } from './utils/ImageSizing';

const BOOTSTRAP_TIMEOUT_MS = 5000;

const log = getLogger('app');

const controllerCrypto: ControllerCrypto = {
	finishPairing,
	seal,
	signRequest,
	startPairing,
	unseal,
	verifyStaleRefusal,
};

function defaultDeviceName(): string {
	try {
		return Device.getModel().trim();
	} catch {
		return '';
	}
}

interface AppState {
	authErrorMessage: InternalError<string> | null;
	connectionMode: ConnectionMode;
	downloadingCount: number;
	isAuthenticating: boolean;
	isAuthRequired: boolean;
	isBootstrapped: boolean;
	isSessionExpiredOpen: boolean;
	offlineDataInvalidations: number;
	quickConnectCode: string | null;
	serverName: string;
	serverUrlPrefill: string;
	version: number;
}

export interface AppViewModel {
	// only ever supplied by the dev app root (//atolla_app_dev); undefined in the released build
	devTools?: DevTools;
	featureFlags?: FeatureFlags;
}

export class App extends StatefulComponent<AppViewModel, AppState> {
	private readonly createdAt = Date.now();
	private readonly deviceUserScopeKey = this.resolveDeviceUserScopeKey();
	private readonly featureFlags: FeatureFlags = this.viewModel.featureFlags ?? {
		multiRoom: true,
	};
	private authService = this.createAuthService();
	// the window width is fixed for the process lifetime (the app is portrait-only and opts out of
	// iPad multitasking), so grid sizing reads it once here rather than re-measuring per render
	private preferences = new Preferences(
		new PersistentStore('atolla/preferences', {
			deviceGlobal: true,
		}),
		Device.getWindowWidth(),
	);
	private barColors = new BarColorStore();
	private readonly speakerSigner = new SpeakerSigner(controllerCrypto, () => Date.now());
	private playersStore = new PlayersStore({
		controllerId: () => this.sessionManager.getEffectiveDeviceId(),
		createClient: (baseUrl) =>
			new PlayerClient(
				baseUrl,
				new TimedTransport(new HTTPClient(), {
					timedOut: PlayerErrors.PLAYER_TIMED_OUT,
				}),
				this.speakerSigner,
				controllerCrypto,
			),
		createStatusClient: (baseUrl) =>
			new PlayerClient(
				baseUrl,
				new TimedTransport(new HTTPClient(), {
					timedOut: PlayerErrors.PLAYER_TIMED_OUT,
					timeoutMs: 30_000,
				}),
				this.speakerSigner,
				controllerCrypto,
			),
		crypto: controllerCrypto,
		deviceName: () => this.sessionManager.getEffectiveDeviceName(),
		networkTransport: () => this.networkStatus.getTransport(),
		provisioning: {
			mint: (player) => this.playerCredential(player),
			userId: () => this.sessionManager.getSession()?.userId ?? '',
		},
		store: new PersistentStore('atolla/players', {
			deviceGlobal: true,
			enableEncryption: true,
		}),
	});
	private readonly upcoming = new UpcomingService(
		new PersistentStore('atolla/integrations/lidarr/upcoming', {
			deviceGlobal: true,
		}),
	);
	private readonly atollaStats = new AtollaStatsConnection({
		createClient: (url, token) =>
			new AtollaStatsClient(
				new TimedTransport(new HTTPClient(), {
					timedOut: IntegrationErrors.TIMED_OUT,
				}),
				url,
				token,
			),
		isLive: () => this.connectivity.isLive(),
		showToast: (message) =>
			this.toastService.show({
				message,
				variant: ToastTypes.error,
			}),
		store: new PersistentStore('atolla/integrations/atolla-stats/auth', {
			deviceGlobal: true,
			enableEncryption: true,
		}),
	});
	private readonly audioMuse = new AudioMuseConnection({
		createClient: (url, token) =>
			new AudioMuseClient(
				new TimedTransport(new HTTPClient(), {
					timedOut: IntegrationErrors.TIMED_OUT,
				}),
				url,
				token,
				() => this.sessionManager.getSession()?.userId ?? '',
			),
		downloadedTracks: () =>
			this.downloadService
				.getAllTracks()
				.filter((entry) => entry.complete)
				.map((entry) => entry.track),
		store: new PersistentStore('atolla/integrations/audiomuse/auth', {
			deviceGlobal: true,
			enableEncryption: true,
		}),
	});
	private readonly integrations = new Integrations({
		audioMuse: this.audioMuse,
	});
	private readonly lidarr = new LidarrConnection({
		createClient: (url, apiKey) =>
			new LidarrClient(
				new TimedTransport(new HTTPClient(), {
					timedOut: IntegrationErrors.TIMED_OUT,
				}),
				url,
				apiKey,
			),
		store: new PersistentStore('atolla/integrations/lidarr/auth', {
			deviceGlobal: true,
			enableEncryption: true,
		}),
		upcoming: this.upcoming,
	});
	private readonly playbackReporting = new PlaybackReportingConnection({
		createClient: () =>
			new PlaybackReportingClient(
				new TimedTransport(new HTTPClient(), {
					timedOut: IntegrationErrors.TIMED_OUT,
				}),
				this.sessionManager.getSession()?.serverUrl ?? '',
				this.sessionManager.getAuthHeader(),
				() => this.connectivity.isLive(),
			),
		store: new PersistentStore('atolla/integrations/playback-reporting/connection', {
			deviceGlobal: true,
		}),
	});
	private sessionController = new SessionController();
	private toastService = new ToastService();
	private modalSlot = new DetachedSlot();
	private sessionModalSlot = new DetachedSlot();
	private toastSlot = new DetachedSlot();
	private readonly diagnosticsStore = new Lazy(
		() =>
			new PersistentStore('atolla/diagnostics', {
				deviceGlobal: true,
			}),
	);
	private readonly playlistCreateService = new PlaylistCreateService(
		new PersistentStore('atolla/playlist_creates', {
			deviceGlobal: true,
		}),
	);
	private readonly playlistEditService = new PlaylistEditService(
		new PersistentStore('atolla/playlist_edits', {
			deviceGlobal: true,
		}),
	);
	private playbackStore = new PlaybackStore();
	private readonly speakerOutput = new SpeakerOutput({
		createClient: (baseUrl) =>
			new PlayerClient(
				baseUrl,
				new TimedTransport(new HTTPClient(), {
					timedOut: PlayerErrors.PLAYER_TIMED_OUT,
				}),
				this.speakerSigner,
				controllerCrypto,
			),
		isOffline: () => this.connectivity.getMode() === ConnectionModes.offline,
		playbackStore: this.playbackStore,
		playersStore: this.playersStore,
		showToast: (model) => this.toastService.show(model),
		trackCacheMaxTracks: () => this.preferences.trackCacheMaxTracks,
		uploader: new MediaUploaderNativeAdapter(),
		userId: () => this.sessionManager.getSession()?.userId ?? '',
		wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
	});
	private downloadService = new DownloadService({
		cacheImage: (id, url, category) => this.assetCache.cacheImageAsset(id, url, category),
		cacheTrack: (trackId, url) => {
			const authHeader = this.sessionManager.getAuthHeader();
			return this.downloadWorkerClient.target.api
				.cacheDownloadedTrack(trackId, url, authHeader)
				.catch((error: unknown) => {
					if (isUnauthorizedCacheError(error)) {
						this.connectivity.expireSessionIfCurrent(authHeader);
					}
					throw error;
				});
		},
		canDownload: () => this.networkStatus.isReachable() && this.connectivity.isLive(),
		getTotalDownloadedSizeBytes: () => getAtollaDownloadedCacheTotalSizeBytes(),
		getTrackPlaybackUrl: (trackId) => getAtollaDownloadedTrackFileUrl(trackId),
		onTrackDownloaded: (trackId) => {
			this.playbackOrchestrator.handleTrackCached(trackId);
			this.prefetchDownloadedTrackLyrics(trackId);
		},
		removeTrack: (trackId) => this.downloadWorkerClient.target.api.removeDownloadedTrack(trackId),
		removeTracks: (trackIds) =>
			this.downloadWorkerClient.target.api.removeDownloadedTracks(trackIds),
		store: new PersistentStore('atolla/downloads', {
			deviceGlobal: true,
		}),
	});
	private playbackOrchestrator: PlaybackOrchestrator = new PlaybackOrchestrator({
		cacheAlbumArt: (id, imageUrl) => this.assetCache.cacheImageAsset(id, imageUrl, 'album_art'),
		downloads: this.downloadService,
		getAudioFileUrl: (trackId) => this.assetCache.getAudioPathForWaveform(trackId),
		getAuthHeader: () => this.sessionManager.getAuthHeader(),
		getServerId: () => this.sessionManager.getSession()?.serverId ?? '',
		getTrackCacheMaxTracks: () => this.preferences.trackCacheMaxTracks,
		getTrackCacheUrl: (trackId) => this.connectivity.getTransport().getTrackCacheUrl(trackId),
		getTransportToken: () => this.connectivity.getTransport(),
		isOfflinePlaybackMode: () => this.connectivity.getMode() === ConnectionModes.offline,
		notification: new TrackPlaybackNotificationAdapter(),
		onPlaybackTick: () => {
			this.playbackOrchestrator.reconcilePlaybackState();
			this.requestRerender();
		},
		playbackStore: this.playbackStore,
		prewarmArtwork: (id, imageUrl) => this.assetCache.prewarmNowPlayingArtwork(id, imageUrl),
		refreshTrackCachedCount: () => {},
		requestOverlayRerender: () => this.requestRerender(),
		requestRerender: () => this.requestRerender(),
		resolveArtistLogoUrl: (artistId) =>
			Promise.resolve(this.connectivity.getTransport().getArtistLogoUrl(artistId)),
		showToast: (model) => this.toastService.show(model),
		trackSourceNative: new TrackSourceNativeAdapter((authHeader) =>
			this.connectivity.expireSessionIfCurrent(authHeader),
		),
	});
	private downloadWorkerClient = new Lazy<IWorkerServiceClient<IDownloadNativeWorker>>(() =>
		startWorkerService(DownloadNativeWorkerEntryPoint, []),
	);
	private networkStatus = new NetworkStatus({
		getStatusJson: () => {
			try {
				return getAtollaNetworkStatus();
			} catch {
				return '';
			}
		},
		observe: (onChange) => {
			try {
				setAtollaNetworkStatusObserver(onChange);
			} catch {
				return () => {};
			}
			return () => {
				try {
					clearAtollaNetworkStatusObserver();
				} catch {}
			};
		},
	});
	private downloadSyncService = new DownloadSyncService({
		downloadService: this.downloadService,
	});
	private assetCache = new AssetCache();
	private sessionManager: SessionManager = new SessionManager({
		applyState: (partial) => this.applyConnectionState(partial),
		authService: this.authService,
		createHttpClient: (baseUrl) => new HTTPClient(baseUrl),
		defaultDeviceName: defaultDeviceName(),
		onSessionChanged: (session) => this.connectivity.handleSessionChanged(session),
		preferences: this.preferences,
		showToast: (message) =>
			this.toastService.show({
				message,
				variant: ToastTypes.error,
			}),
	});
	private connectivity: Connectivity = new Connectivity({
		applyState: (partial) => this.applyConnectionState(partial),
		downloadService: this.downloadService,
		integrations: this.integrations,
		onIntegrationsChanged: () => this.requestRerender(),
		onOnline: () => this.startReconnectSync(),
		onSessionExpired: () => this.handleSessionExpired(),
		onUserChanged: (userId) => this.userScope.activate(userId),
		playlistCreateService: this.playlistCreateService,
		playlistEditService: this.playlistEditService,
		preferences: this.preferences,
		resolveCachedImage: (category, identity) => this.resolveCachedImage(category, identity),
		sessionManager: this.sessionManager,
		setImageSourcesOffline: (offline) => configureImageSourcesOffline(offline),
		setNativeAuthHeader: (header, serverUrl) => this.pushNativeAuthHeader(header, serverUrl),
		showToast: (message) =>
			this.toastService.show({
				message,
				variant: ToastTypes.error,
			}),
	});
	private userScope: UserScope = new UserScope({
		assetCache: this.assetCache,
		atollaStats: this.atollaStats,
		downloadService: this.downloadService,
		getConnectionMode: () => this.state.connectionMode,
		getTransport: () => this.connectivity.getTransport(),
		playbackOrchestrator: this.playbackOrchestrator,
		playbackReporting: this.playbackReporting,
		playbackStore: this.playbackStore,
		playlistCreateService: this.playlistCreateService,
		playlistEditService: this.playlistEditService,
		requestRerender: () => this.requestRerender(),
	});

	private lastSyncEditErrors: Array<PlaylistEditError> = [];
	private unsubscribeToast?: () => void;
	private readonly handleRequestModeChange = (mode: ConnectionMode): Promise<boolean> =>
		this.connectivity.setMode(mode);

	state: AppState = {
		authErrorMessage: null,
		connectionMode: ConnectionModes.offline,
		downloadingCount: 0,
		isAuthenticating: false,
		isAuthRequired: false,
		isBootstrapped: false,
		isSessionExpiredOpen: false,
		offlineDataInvalidations: 0,
		quickConnectCode: null,
		serverName: '',
		serverUrlPrefill: '',
		version: 0,
	};

	onCreate(): void {
		this.logBootPhase('fields');
		configureAlbumArtMaxDimension(
			deriveAlbumArtMaxDimension(EXPANDED_ARTWORK_SIZE, Device.getDisplayScale()),
		);
		this.unsubscribeToast = this.toastService.subscribe(() => {
			const active = this.toastService.getCurrent();
			this.toastSlot.slotted(
				active
					? () => {
							<Toast
								animationsEnabled={this.preferences.animationsEnabled}
								closing={active.closing}
								detail={active.model.detail}
								message={active.model.message}
								onDismissed={() => this.toastService.dismissed()}
								onTap={active.model.onTap}
								variant={active.model.variant}
							/>;
						}
					: EMPTY_SLOT_RENDERER,
			);
		});
		try {
			Logger.register({
				clearLog: clearAtollaLog,
				shareLog: shareAtollaLog,
				writeLog: writeAtollaLog,
			});
		} catch {
			// native logger unavailable (e.g. desktop/test environment)
		}
		this.installGlobalRejectionHandler();
		this.installGlobalErrorHandler();
		void this.playlistCreateService.load();
		try {
			ensureAtollaImageLoaderBootstrap();
		} catch {
			// Android native bootstrap may be unavailable on non-Android targets
		}
		try {
			ensureAtollaHapticsBootstrap();
		} catch {
			// native bootstrap may be unavailable on non-Android/iOS targets
		}
		try {
			ensureAtollaOverlayHostBootstrap();
		} catch {
			// overlay-window spike bootstrap is iOS-only
		}
		this.playbackOrchestrator.start();
		if (this.featureFlags.multiRoom) {
			this.speakerOutput.start();
		}
		this.sessionController.register({
			applyDeviceName: (value) => this.connectivity.applyDeviceName(value),
			connectionMode: () => this.state.connectionMode,
			defaultDeviceId: () => this.preferences.jellyfinClientDeviceId,
			defaultDeviceName: () => defaultDeviceName(),
			expireSession: () => this.connectivity.expireSession(),
			logout: () => this.connectivity.logout(),
			requestModeChange: (mode) => this.connectivity.setMode(mode),
			serverName: () => this.state.serverName,
			serverUrl: () => this.state.serverUrlPrefill,
		});
		this.registerDisposable(this.preferences.subscribe(() => this.requestRerender()));
		this.registerDisposable(
			this.downloadService.subscribe(() => {
				this.setState({
					downloadingCount: this.downloadService.getDownloadingCount(),
					offlineDataInvalidations: this.downloadService.getOfflineDataInvalidations(),
				});
			}),
		);
		this.downloadService.onAppReady();
		// resume parked downloads the moment the radio comes back, not just on relaunch
		this.registerDisposable(
			this.networkStatus.subscribe(() => {
				if (this.networkStatus.isReachable()) {
					this.downloadService.onAppReady();
				}
			}),
		);
		this.playbackOrchestrator.reconcilePlaybackState();
		this.logBootPhase('oncreate');
		this.startBootstrap();
	}

	onDestroy(): void {
		void this.diagnosticsStore.target.storeString('session_active', '0').catch(() => {});
		this.playbackStore.persistNow();
		this.playbackOrchestrator.dispose();
		this.speakerOutput.dispose();
		if (this.unsubscribeToast) {
			this.unsubscribeToast();
		}
		this.userScope.dispose();
		if (this.downloadWorkerClient.isCreated) {
			this.downloadWorkerClient.target.dispose();
		}
		this.networkStatus.dispose();
	}

	onRender(): void {
		if (!this.state.isBootstrapped) {
			<BootSplash />;
			return;
		}

		if (this.state.isAuthRequired) {
			appServices.clear();
			appShellStore.reset();
			<view style={theme.app.root}>
				<ConnectionView
					animationsEnabled={this.preferences.animationsEnabled}
					errorMessage={this.state.authErrorMessage}
					isConnecting={this.state.isAuthenticating}
					modalSlot={this.modalSlot}
					onCancelConnect={this.handleCancelConnect}
					onConnect={this.handleConnect}
					onLanguageChange={this.handleLanguageChange}
					quickConnectCode={this.state.quickConnectCode}
					selectedLanguage={this.preferences.language}
					serverUrl={this.state.serverUrlPrefill}
					toastService={this.toastService}
				/>
				<DetachedSlotRenderer detachedSlot={this.modalSlot} />
				<DetachedSlotRenderer detachedSlot={this.toastSlot} />
			</view>;
			return;
		}

		appServices.set({
			barColors: this.barColors,
			connectionMode: this.state.connectionMode,
			downloadingCount: this.state.downloadingCount,
			downloadService: this.downloadService,
			featureFlags: this.featureFlags,
			lyricsService: this.userScope.getLyricsService(),
			modalSlot: this.modalSlot,
			networkStatus: this.networkStatus,
			onRequestModeChange: this.handleRequestModeChange,
			paletteQueue: this.userScope.getPaletteQueue(),
			paletteService: this.userScope.getPaletteService(),
			pinnedItemsStore: this.userScope.getPinnedItemsStore(),
			playbackOrchestrator: this.playbackOrchestrator,
			playbackStore: this.playbackStore,
			playlistEditService: this.playlistEditService,
			preferences: this.preferences,
			sessionModalSlot: this.sessionModalSlot,
			toastService: this.toastService,
			toastSlot: this.toastSlot,
			transport: this.connectivity.getTransport(),
			viewCache: this.userScope.getViewCache(),
		});
		<view style={theme.app.root}>
			<AuthedApp
				atollaStats={this.atollaStats}
				audioMuse={this.audioMuse}
				connectionMode={this.state.connectionMode}
				devTools={this.viewModel.devTools}
				downloadService={this.downloadService}
				featureFlags={this.featureFlags}
				homeViewModel={this.buildHomeViewModel()}
				libraryViewModel={this.buildLibraryViewModel()}
				lidarr={this.lidarr}
				lyricsService={this.userScope.getLyricsService()}
				modalSlot={this.modalSlot}
				paletteService={this.userScope.getPaletteService()}
				playbackOrchestrator={this.playbackOrchestrator}
				playbackReporting={this.playbackReporting}
				playbackStore={this.playbackStore}
				playersStore={this.playersStore}
				preferences={this.preferences}
				searchViewModel={this.buildSearchViewModel()}
				sessionController={this.sessionController}
				toastService={this.toastService}
			/>
		</view>;
	}

	private applyConnectionState(partial: Partial<AppState>): void {
		if (this.isDestroyed()) {
			return;
		}
		this.setState(partial);
		if (partial.connectionMode !== undefined) {
			this.speakerOutput.connectionModeChanged();
		}
		if (this.state.isSessionExpiredOpen) {
			this.openSessionExpiredModal();
		}
	}

	private applyLoadedSettingsEffects(): void {
		try {
			setAtollaImageLoaderDiskCacheMaxBytes(this.preferences.imageCacheMaxBytes);
		} catch {
			// native disk cache unavailable on non-Android targets
		}
		const trackCacheMaxTracks = this.preferences.trackCacheMaxTracks;
		if (Number.isFinite(trackCacheMaxTracks) && trackCacheMaxTracks > 0) {
			try {
				setAtollaTrackCacheMaxTracks(trackCacheMaxTracks);
			} catch {
				// native track cache limit unavailable on non-Android targets
			}
		}
		if (this.preferences.language !== DEFAULT_LANGUAGE) {
			applyLanguage(this.preferences.language, Strings);
		}
		Logger.setEnabled(this.preferences.debugLoggingEnabled);
	}

	private buildHomeViewModel() {
		return {
			audioMuse: this.connectivity.getIntegrations().audioMuse,
			connectionMode: this.state.connectionMode,
			downloadService: this.downloadService,
			lidarr: this.lidarr,
			lyricsService: this.userScope.getLyricsService(),
			modalSlot: this.modalSlot,
			networkStatus: this.networkStatus,
			onInitialLoadSettled: this.handleHomeInitialLoadSettled,
			onThisDayService: this.userScope.getOnThisDayService(),
			paletteQueue: this.userScope.getPaletteQueue(),
			pinnedItemsStore: this.userScope.getPinnedItemsStore(),
			playbackStore: this.playbackStore,
			playlistEditService: this.playlistEditService,
			preferences: this.preferences,
			recentlyAddedService: this.userScope.getRecentlyAddedService(),
			recentlyPlayedTracks: this.playbackOrchestrator.getRecentlyPlayedTracks(),
			toastService: this.toastService,
			transport: this.connectivity.getTransport(),
			upcoming: this.upcoming,
			viewCache: this.userScope.getViewCache(),
		};
	}

	private buildLibraryViewModel() {
		return {
			connectionMode: this.state.connectionMode,
			downloadService: this.downloadService,
			lyricsService: this.userScope.getLyricsService(),
			modalSlot: this.modalSlot,
			networkStatus: this.networkStatus,
			offlineDataInvalidations: this.state.offlineDataInvalidations,
			paletteQueue: this.userScope.getPaletteQueue(),
			pinnedItemsStore: this.userScope.getPinnedItemsStore(),
			playbackStore: this.playbackStore,
			playlistEditService: this.playlistEditService,
			preferences: this.preferences,
			toastService: this.toastService,
			transport: this.connectivity.getTransport(),
			viewCache: this.userScope.getViewCache(),
		};
	}

	private buildSearchViewModel() {
		return {
			audioMuse: this.connectivity.getIntegrations().audioMuse,
			downloadService: this.downloadService,
			lyricsService: this.userScope.getLyricsService(),
			modalSlot: this.modalSlot,
			networkStatus: this.networkStatus,
			paletteQueue: this.userScope.getPaletteQueue(),
			pinnedItemsStore: this.userScope.getPinnedItemsStore(),
			playbackStore: this.playbackStore,
			playlistEditService: this.playlistEditService,
			preferences: this.preferences,
			searchStore: this.userScope.getSearchStore(),
			toastService: this.toastService,
			transport: this.connectivity.getTransport(),
			viewCache: this.userScope.getViewCache(),
		};
	}

	private closeModalSlot = (): void => {
		closeSlot(this.modalSlot);
	};

	private commitBootstrapped(): void {
		if (this.isDestroyed()) {
			return;
		}

		this.setState({
			isBootstrapped: true,
		});
		this.logBootPhase('committed');
		if (Device.isAndroid()) {
			this.renderer.onLayoutComplete(() => reportAtollaFullyDrawn());
		}
		this.playbackOrchestrator.notifyAppReady();
		this.downloadService.onAppReady();
		// cold start doesn't fire onOnline(), so kick the downloaded-collection sync here
		this.syncDownloadedCollections();
	}

	private createAuthService(): JellyfinAuthService {
		const authStoreNamespace = `atolla/device-user/${this.deviceUserScopeKey}/jellyfin_auth`;
		const sharedOptions = {
			client: new HTTPClient(),
		};

		try {
			return new JellyfinAuthService({
				...sharedOptions,
				store: new JellyfinAuthStore(
					new PersistentStore(authStoreNamespace, {
						deviceGlobal: true,
						enableEncryption: true,
					}),
				),
			});
		} catch {
			return new JellyfinAuthService({
				...sharedOptions,
				store: new InMemoryAuthStore(),
			});
		}
	}

	private playerCredential(player: Player): Promise<MediaServer> {
		const session = this.sessionManager.getSession();
		if (session === null) {
			return Promise.reject(AuthErrors.SESSION_EXPIRED);
		}

		return mintPlayerCredential(this.authService, player, session);
	}

	private handleCancelConnect = (): void => {
		this.connectivity.cancelConnect();
	};

	private handleConnect = (serverUrl: string): void => {
		this.connectivity.connect(serverUrl);
	};

	private handleHomeInitialLoadSettled = (): void => {
		this.logBootPhase('home');
		// TODO(waveform-migration): remove once it's been long enough that all uses of old waveform cache have been replaced
		this.userScope.migrateWaveforms();
	};

	private handleLanguageChange = (code: LanguageCode): void => {
		applyLanguage(code, Strings);
		void this.preferences.setLanguage(code);
		this.requestRerender();
	};

	private handleSessionExpired = (): void => {
		this.setState({
			isSessionExpiredOpen: true,
		});
		this.openSessionExpiredModal();
	};

	private handleSessionExpiredDismiss = (): void => {
		this.setState({
			isSessionExpiredOpen: false,
		});
		this.connectivity.cancelConnect();
		closeSlot(this.sessionModalSlot);
	};

	private handleSessionExpiredSignIn = (): void => {
		void this.connectivity.reauthenticate(this.state.serverUrlPrefill).then((connected) => {
			if (!connected) {
				return;
			}
			this.setState({
				isSessionExpiredOpen: false,
			});
			closeSlot(this.sessionModalSlot);
		});
	};

	private handleSyncBannerTap = (): void => {
		this.toastService.dismissed();
		const errors = this.lastSyncEditErrors;
		if (errors.length === 0) {
			return;
		}
		const errorBody = errors
			.map((e) => Strings.playlistEditErrorBody(e.type, e.playlistName, e.error))
			.join('\n\n');
		this.modalSlot.slotted(() => {
			<Modal
				body={errorBody}
				onClose={this.closeModalSlot}
				title={Strings.playlistEditErrorTitle()}
			/>;
		});
	};

	private installGlobalErrorHandler(): void {
		try {
			const globalScope = globalThis as unknown as {
				addEventListener?: (type: string, handler: (event: unknown) => void) => void;
				onerror?: ((...args: Array<unknown>) => void) | null;
			};
			const handler = (raw: unknown): void => {
				const error =
					(
						raw as {
							error?: unknown;
						}
					)?.error ??
					(
						raw as {
							message?: unknown;
						}
					)?.message ??
					raw;
				log.error('uncaught error', {
					message: error instanceof Error ? error.message : String(error),
					stack: error instanceof Error ? error.stack : undefined,
				});
			};
			if (typeof globalScope.addEventListener === 'function') {
				globalScope.addEventListener('error', handler);
			} else {
				globalScope.onerror = (...args: Array<unknown>) => handler(args[4] ?? args[0]);
			}
		} catch {
			// runtime does not support a global error hook, per-call guards cover us
		}
	}

	private installGlobalRejectionHandler(): void {
		try {
			const globalScope = globalThis as unknown as {
				addEventListener?: (type: string, handler: (event: unknown) => void) => void;
				onunhandledrejection?: ((event: unknown) => void) | null;
			};
			const handler = (event: unknown): void => {
				const reason =
					(
						event as {
							reason?: unknown;
						}
					)?.reason ?? event;
				log.error('swallowed async error', {
					message: reason instanceof Error ? reason.message : String(reason),
				});
				try {
					(
						event as {
							preventDefault?: () => void;
						}
					)?.preventDefault?.();
				} catch {
					// preventDefault not supported, logging already done
				}
			};
			if (typeof globalScope.addEventListener === 'function') {
				globalScope.addEventListener('unhandledrejection', handler);
			} else {
				globalScope.onunhandledrejection = handler;
			}
		} catch {
			// runtime does not support a global rejection hook, per-call guards cover us
		}
	}

	private async loadAndConnect(): Promise<void> {
		await Promise.all([
			this.preferences.load().then(() => this.logBootPhase('preferences')),
			this.atollaStats.load().then(() => this.logBootPhase('atolla-stats')),
			this.audioMuse.load().then(() => this.logBootPhase('audiomuse')),
			this.lidarr.load().then(() => this.logBootPhase('lidarr')),
			this.playbackReporting.load().then(() => this.logBootPhase('playback-reporting')),
		]);
		this.applyLoadedSettingsEffects();
		this.logBootPhase('settings');
		const session = await this.sessionManager.loadSession();
		this.logBootPhase('session');
		await this.connectivity.bootstrap(session);
		this.logBootPhase('connectivity');
	}

	private logBootPhase(phase: string): void {
		log.info('boot phase', {
			ms: Date.now() - this.createdAt,
			phase,
		});
	}

	private markSessionStartAndDetectPriorCrash(): void {
		void this.diagnosticsStore.target
			.fetchString('session_active')
			.then((value) => {
				if (value === '1') {
					log.warn('previous session ended without clean shutdown');
				}
				return this.diagnosticsStore.target.storeString('session_active', '1');
			})
			.catch(() => {});
	}

	private openSessionExpiredModal(): void {
		this.sessionModalSlot.slotted(() => {
			<SessionExpiredModal
				animationsEnabled={this.preferences.animationsEnabled}
				errorMessage={this.state.authErrorMessage}
				isConnecting={this.state.isAuthenticating}
				onSignIn={this.handleSessionExpiredSignIn}
				onStayOffline={this.handleSessionExpiredDismiss}
				quickConnectCode={this.state.quickConnectCode}
				toastService={this.toastService}
			/>;
		});
	}

	private prefetchDownloadedTrackLyrics(trackId: string): void {
		if (!this.preferences.includeLyricsInDownloads) {
			return;
		}

		const track = this.downloadService.getTrack(trackId)?.track;
		if (track) {
			appServices.get()?.lyricsService.prefetch(track);
		}
	}

	private pushNativeAuthHeader(header: string, serverUrl: string): void {
		try {
			setAtollaImageLoaderAuthHeader(header, serverUrl);
		} catch {
			// native image loader bootstrap may be unavailable on non-Android/iOS targets
		}
		try {
			setAtollaTrackPlaybackAuthHeader(header);
		} catch {
			// native playback module may be unavailable on non-Android/iOS targets
		}
	}

	private requestRerender(): void {
		if (this.isDestroyed()) {
			return;
		}
		this.setState({
			version: this.state.version + 1,
		});
	}

	private resolveCachedImage(category: string, identity: string): string | null {
		try {
			return resolveAtollaCachedImage(category, identity) || null;
		} catch {
			return null;
		}
	}

	private resolveDeviceUserScopeKey(): string {
		try {
			const raw = getAtollaDeviceUserScopeKey();
			if (typeof raw !== 'string') {
				return 'unknown';
			}
			const trimmed = raw.trim();
			if (trimmed.length === 0) {
				return 'unknown';
			}
			return trimmed.replace(/[^a-zA-Z0-9._-]/g, '_');
		} catch {
			return 'unknown';
		}
	}

	private startBootstrap(): void {
		void (async () => {
			try {
				await Promise.race([
					this.loadAndConnect(),
					new Promise<never>((_, reject) =>
						setTimeout(() => reject(new Error('bootstrap timeout')), BOOTSTRAP_TIMEOUT_MS),
					),
				]);
			} catch {
				if (!this.isDestroyed() && !this.state.isBootstrapped) {
					this.logBootPhase('fallback');
					// the timeout already fired, so this must not wait on the download index too
					void this.connectivity.bootstrap(null, {
						waitForDownloadIndex: false,
					});
				}
			}
			this.markSessionStartAndDetectPriorCrash();
			this.commitBootstrapped();
		})();
	}

	// reconcile downloaded playlists/genres with the server on every online transition;
	// a no-op unless the connection mode is online. single-flight in the sync service, so
	// overlapping with the cold-start trigger is safe
	private syncDownloadedCollections(): void {
		if (this.connectivity.getMode() !== ConnectionModes.online) {
			return;
		}
		fireAndForget(
			'download-sync',
			this.downloadSyncService.syncAll(this.connectivity.getTransport()),
		);
	}

	private startReconnectSync(): void {
		this.syncDownloadedCollections();
		const coordinator = this.userScope.getReconnectSync();
		if (!coordinator) return;
		const transport = this.connectivity.getTransport();
		fireAndForget(
			'reconnect-sync',
			coordinator
				.run(transport, (progress) => {
					if (this.isDestroyed()) return;
					this.toastService.showPersistent({
						message: syncToastText(progress),
						variant: ToastTypes.progress,
					});
				})
				.then((result) => {
					if (this.isDestroyed()) return;
					this.lastSyncEditErrors = result.playlistEditErrors;
					if (result.total === 0) {
						return;
					}
					if (result.status === 'partial') {
						this.toastService.show(
							{
								message: syncToastText(result),
								onTap: this.handleSyncBannerTap,
								variant: ToastTypes.error,
							},
							6000,
						);
						return;
					}
					this.toastService.show(
						{
							message: syncToastText(result),
							variant: ToastTypes.success,
						},
						2500,
					);
				}),
		);
	}
}

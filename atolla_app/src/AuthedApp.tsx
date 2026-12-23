import Strings from 'atolla_app/src/Strings';
import type { DownloadService } from 'atolla_player/src/services/DownloadService';
import type { NativeAudioPlaybackError } from 'atolla_player/src/services/NativeAudioPlaybackEventSync';
import type { PlaybackStore } from 'atolla_player/src/stores/Playback';
import { StatefulComponent } from 'valdi_core/src/Component';
import { Device } from 'valdi_core/src/Device';
import { Style } from 'valdi_core/src/Style';
import type { DetachedSlot } from 'valdi_core/src/slot/DetachedSlot';
import type { NavigationController } from 'valdi_navigation/src/NavigationController';
import type { View } from 'valdi_tsx/src/NativeTemplateElements';
import type { DevTools } from './dev/DevTools';
import type { FeatureFlags } from './FeatureFlags';
import type { AtollaStatsConnection } from './integrations/atolla-stats/Connection';
import type { AudioMuseConnection } from './integrations/audiomuse/Connection';
import type { LidarrConnection } from './integrations/lidarr/Connection';
import type { PlaybackReportingConnection } from './integrations/playback-reporting/Connection';
import { type ConnectionMode, type FooterTab, FooterTabs } from './models/App';
import type { ArtworkPaletteService } from './services/ArtworkPaletteService';
import { backNavRouter } from './services/BackNavRouter';
import type { LogoColorCheckService } from './services/LogoColorCheckService';
import type { LyricsService } from './services/LyricsService';
import type { PlaybackOrchestrator } from './services/PlaybackOrchestrator';
import type { SessionController } from './services/SessionController';
import type { ToastService } from './services/ToastService';
import { appShellStore } from './stores/AppShell';
import type { Clock } from './stores/Clock';
import { headerStore } from './stores/Header';
import type { PlayersStore } from './stores/Players';
import type { Preferences } from './stores/Preferences';
import { theme } from './theme';
import { ErrorBoundary } from './ui/components/ErrorBoundary';
import { GaplessPlayer } from './ui/components/GaplessPlayer';
import { HomeTab, type HomeTabViewModel } from './ui/tabs/Home';
import { LibraryView, type LibraryViewModel } from './ui/tabs/Library';
import { PlayersTab } from './ui/tabs/Players';
import { SearchTab } from './ui/tabs/Search';
import { SettingsTab } from './ui/tabs/Settings';
import { OverlayHost } from './ui/views/OverlayHost';
import type { SearchViewModel } from './ui/views/SearchView';

export interface AuthedAppViewModel {
	atollaStats: AtollaStatsConnection;
	audioMuse: AudioMuseConnection;
	clock: Clock;
	connectionMode: ConnectionMode;
	devTools?: DevTools;
	downloadService: DownloadService;
	featureFlags: FeatureFlags;
	homeViewModel: Omit<HomeTabViewModel, 'onNavigationControllerReady'>;
	libraryViewModel: Omit<LibraryViewModel, 'active' | 'onNavigationControllerReady' | 'preload'>;
	lidarr: LidarrConnection;
	logoColorCheckService: LogoColorCheckService;
	lyricsService: LyricsService;
	modalSlot: DetachedSlot;
	paletteService: ArtworkPaletteService;
	playbackOrchestrator: PlaybackOrchestrator;
	playbackReporting: PlaybackReportingConnection;
	playbackStore: PlaybackStore;
	playersStore: PlayersStore;
	preferences: Preferences;
	searchViewModel: Omit<SearchViewModel, 'active' | 'navigationController'>;
	sessionController: SessionController;
	toastService: ToastService;
}

export interface AuthedAppState {
	homeInitialLoadSettled: boolean;
	revision: number;
}

export class AuthedApp extends StatefulComponent<AuthedAppViewModel, AuthedAppState> {
	state: AuthedAppState = {
		homeInitialLoadSettled: false,
		revision: 0,
	};

	private androidBackObserverInstalled = false;

	private handlePlaybackError = (error: NativeAudioPlaybackError): void => {
		this.viewModel.playbackOrchestrator.handlePlaybackError(error);
	};

	private handlePlaybackEvent = (event: string): void => {
		this.viewModel.playbackOrchestrator.handlePlaybackEvent(event);
	};

	private handleTrackCompleted = (): void => {
		this.viewModel.playbackOrchestrator.handleTrackCompleted();
	};

	onCreate(): void {
		this.registerDisposable(
			appShellStore.subscribe(() =>
				this.setState({
					revision: this.state.revision + 1,
				}),
			),
		);
		this.registerDisposable(this.viewModel.preferences.subscribe(this.publishTitleHeaders));
		backNavRouter.setActiveTab(appShellStore.activeFooterTab);
		this.publishTitleHeaders();
	}

	onDestroy(): void {
		if (this.androidBackObserverInstalled) {
			Device.setBackButtonObserver(undefined);
		}
	}

	onRender(): void {
		const home = this.viewModel.homeViewModel;
		const library = this.viewModel.libraryViewModel;

		<view style={theme.app.root}>
			<view style={theme.app.content}>
				<GaplessPlayer
					activeSourceUrl={this.viewModel.playbackOrchestrator.getTrackPlaybackSourceUrl()}
					featureFlags={this.viewModel.featureFlags}
					isPlaying={this.viewModel.playbackStore.isPlaying}
					nextSourceUrl={this.viewModel.playbackOrchestrator.getNextTrackSourceUrl()}
					onPlaybackError={this.handlePlaybackError}
					onPlaybackEvent={this.handlePlaybackEvent}
					onTrackCompleted={this.handleTrackCompleted}
					playbackStore={this.viewModel.playbackStore}
					playersStore={this.viewModel.playersStore}
				/>

				<view style={this.tabStyle(FooterTabs.home)}>
					<ErrorBoundary resetKey='home'>
						<HomeTab
							audioMuse={home.audioMuse}
							clock={home.clock}
							connectionMode={home.connectionMode}
							downloadService={home.downloadService}
							lidarr={home.lidarr}
							logoColorCheckService={home.logoColorCheckService}
							lyricsService={home.lyricsService}
							modalSlot={home.modalSlot}
							networkStatus={home.networkStatus}
							onInitialLoadSettled={this.handleHomeInitialLoadSettled}
							onNavigationControllerReady={this.captureHomeController}
							onThisDayService={home.onThisDayService}
							paletteQueue={home.paletteQueue}
							pinnedItemsStore={home.pinnedItemsStore}
							playbackStore={home.playbackStore}
							playlistEditService={home.playlistEditService}
							preferences={home.preferences}
							recentlyAddedService={home.recentlyAddedService}
							recentlyPlayedTracks={home.recentlyPlayedTracks}
							toastService={home.toastService}
							transport={home.transport}
							upcoming={home.upcoming}
							viewCache={home.viewCache}
						/>
					</ErrorBoundary>
				</view>

				<view style={this.tabStyle(FooterTabs.library)}>
					<ErrorBoundary resetKey='library'>
						<LibraryView
							active={appShellStore.activeFooterTab === FooterTabs.library}
							connectionMode={library.connectionMode}
							downloadService={library.downloadService}
							logoColorCheckService={library.logoColorCheckService}
							lyricsService={library.lyricsService}
							modalSlot={library.modalSlot}
							networkStatus={library.networkStatus}
							offlineDataInvalidations={library.offlineDataInvalidations}
							onNavigationControllerReady={this.captureLibraryController}
							paletteQueue={library.paletteQueue}
							pinnedItemsStore={library.pinnedItemsStore}
							playbackStore={library.playbackStore}
							playlistEditService={library.playlistEditService}
							preferences={library.preferences}
							preload={this.state.homeInitialLoadSettled}
							toastService={library.toastService}
							transport={library.transport}
							viewCache={library.viewCache}
						/>
					</ErrorBoundary>
				</view>

				<view style={this.tabStyle(FooterTabs.search)}>
					<ErrorBoundary resetKey='search'>
						<SearchTab
							active={appShellStore.activeFooterTab === FooterTabs.search}
							onNavigationControllerReady={this.captureSearchController}
							search={this.viewModel.searchViewModel}
						/>
					</ErrorBoundary>
				</view>

				{this.viewModel.featureFlags.multiRoom && (
					<view style={this.tabStyle(FooterTabs.players)}>
						<ErrorBoundary resetKey='players'>
							<PlayersTab
								active={appShellStore.activeFooterTab === FooterTabs.players}
								language={this.viewModel.preferences.language}
								modalSlot={this.viewModel.modalSlot}
								paletteService={this.viewModel.paletteService}
								playbackStore={this.viewModel.playbackStore}
								playersStore={this.viewModel.playersStore}
								preferences={this.viewModel.preferences}
								toastService={this.viewModel.toastService}
							/>
						</ErrorBoundary>
					</view>
				)}

				<view style={this.tabStyle(FooterTabs.settings)}>
					<ErrorBoundary resetKey='settings'>
						<SettingsTab
							atollaStats={this.viewModel.atollaStats}
							audioMuse={this.viewModel.audioMuse}
							clock={this.viewModel.clock}
							connectionMode={this.viewModel.connectionMode}
							devTools={this.viewModel.devTools}
							downloadService={this.viewModel.downloadService}
							lidarr={this.viewModel.lidarr}
							logoColorCheckService={this.viewModel.logoColorCheckService}
							lyricsService={this.viewModel.lyricsService}
							modalSlot={this.viewModel.modalSlot}
							paletteService={this.viewModel.paletteService}
							playbackOrchestrator={this.viewModel.playbackOrchestrator}
							playbackReporting={this.viewModel.playbackReporting}
							preferences={this.viewModel.preferences}
							sessionController={this.viewModel.sessionController}
							toastService={this.viewModel.toastService}
							visible={appShellStore.activeFooterTab === FooterTabs.settings}
						/>
					</ErrorBoundary>
				</view>
			</view>

			{Device.isAndroid() && <OverlayHost />}
		</view>;
	}

	private captureHomeController = (controller: NavigationController): void => {
		appShellStore.registerController(FooterTabs.home, controller);
		this.claimAndroidBackIfReady();
	};

	private captureLibraryController = (controller: NavigationController): void => {
		appShellStore.registerController(FooterTabs.library, controller);
		this.claimAndroidBackIfReady();
	};

	private captureSearchController = (controller: NavigationController): void => {
		appShellStore.registerController(FooterTabs.search, controller);
		this.claimAndroidBackIfReady();
	};

	// Every tab stays mounted, so each tab's NavigationRoot grabs Android's single back observer
	// (Device.setBackButtonObserver, last-writer-wins) as it mounts — the last tab to render would
	// otherwise own Back. Re-claim it for the shell once every nav tab has reported its controller,
	// so Back routes to whichever tab is visible. This must run from inside a render (here, a tab's
	// onNavigationControllerReady callback): Device.setBackButtonObserver resolves the target from
	// ValdiContext.current(), which is null in a detached microtask, so the call would no-op there.
	// iOS keeps its native per-page swipe gesture (Device.setBackButtonObserver is Android-only).
	private claimAndroidBackIfReady(): void {
		if (
			this.androidBackObserverInstalled ||
			!Device.isAndroid() ||
			!appShellStore.areNavTabsReady()
		) {
			return;
		}
		Device.setBackButtonObserver(this.handleAndroidBack);
		this.androidBackObserverInstalled = true;
	}

	private handleAndroidBack = (): boolean => backNavRouter.goBack();

	private handleHomeInitialLoadSettled = (): void => {
		this.setState({
			homeInitialLoadSettled: true,
		});
		this.viewModel.homeViewModel.onInitialLoadSettled();
	};

	private publishTitleHeaders = (): void => {
		headerStore.setDescriptor(FooterTabs.home, {
			kind: 'title',
			title: Strings.homeTitle(),
		});
		headerStore.setDescriptor(FooterTabs.settings, {
			kind: 'title',
			title: Strings.settingsTitle(),
		});
		headerStore.setDescriptor(FooterTabs.search, {
			kind: 'title',
			title: Strings.searchTitle(),
		});
		headerStore.setDescriptor(FooterTabs.players, {
			kind: 'title',
			title: Strings.playersTitle(),
		});
	};

	private tabStyle(tab: FooterTab): Style<View> {
		return appShellStore.activeFooterTab === tab ? styles.tabVisible : styles.tabHidden;
	}
}

const styles = {
	tabHidden: new Style<View>({
		bottom: 0,
		left: '100%',
		opacity: 0,
		position: 'absolute',
		top: 0,
		width: '100%',
	}),
	tabVisible: new Style<View>({
		bottom: 0,
		left: 0,
		opacity: 1,
		position: 'absolute',
		top: 0,
		width: '100%',
	}),
};

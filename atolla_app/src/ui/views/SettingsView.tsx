import Strings from 'atolla_app/src/Strings';
import { DEFAULT_LANGUAGE, LANGUAGE_OPTIONS, type LanguageCode } from 'atolla_core/src/Language';
import { applyLanguage } from 'atolla_core/src/Localization';
import type { ClearCacheSelection } from 'atolla_core/src/services/CacheClear';
import { Logger } from 'atolla_core/src/services/Logger';
import { version } from 'atolla_core/src/version';
import type { DownloadService } from 'atolla_player/src/services/DownloadService';
import { StatefulComponent } from 'valdi_core/src/Component';
import { Style } from 'valdi_core/src/Style';
import type { DetachedSlot } from 'valdi_core/src/slot/DetachedSlot';
import type {
	Label,
	Layout,
	ScrollView,
	TextField,
	View,
} from 'valdi_tsx/src/NativeTemplateElements';
import type { DevTools } from '../../dev/DevTools';
import { DevToolsSection } from '../../dev/DevToolsSection';
import {
	clearAtollaNativeCacheCategories,
	requestAtollaImageLoaderDiskCacheStats,
	setAtollaImageLoaderDiskCacheMaxBytes,
} from '../../ImageLoaderBootstrap';
import type { AtollaStatsConnection } from '../../integrations/atolla-stats/Connection';
import type { AudioMuseConnection } from '../../integrations/audiomuse/Connection';
import type { LidarrConnection } from '../../integrations/lidarr/Connection';
import type { PlaybackReportingConnection } from '../../integrations/playback-reporting/Connection';
import { type CardSize, CardSizes, type ConnectionMode } from '../../models/App';
import type { ArtworkPaletteService } from '../../services/ArtworkPaletteService';
import type { LogoColorCheckService } from '../../services/LogoColorCheckService';
import type { LyricsService } from '../../services/LyricsService';
import { localDateKey } from '../../services/OnThisDayService';
import type { PlaybackOrchestrator } from '../../services/PlaybackOrchestrator';
import type { SessionController } from '../../services/SessionController';
import { type ToastService, ToastTypes } from '../../services/ToastService';
import type { Clock } from '../../stores/Clock';
import {
	CARD_SIZE_OPTIONS,
	DEFAULT_CARD_SIZE,
	DEFAULT_IMAGE_CACHE_MAX_BYTES,
	DEFAULT_ON_THIS_DAY_LOOKAHEAD_DAYS,
	DEFAULT_TRACK_CACHE_MAX_TRACKS,
	GB,
	IMAGE_CACHE_SIZE_OPTIONS,
	ON_THIS_DAY_LOOKAHEAD_OPTIONS,
	type Preferences,
	TRACK_CACHE_LIMIT_OPTIONS,
	UPCOMING_LIMIT_OPTIONS,
} from '../../stores/Preferences';
import {
	clearAtollaTrackCache,
	getAtollaTrackCacheEntryCount,
	setAtollaTrackCacheMaxTracks,
} from '../../TrackPlaybackNative';
import { theme, withAlpha } from '../../theme';
import { Button } from '../components/Button';
import { IntegrationsSection } from '../components/IntegrationsSection';
import { SelectOption } from '../components/SelectOption';
import { Toggle } from '../components/Toggle';
import { closeSlot, openSlot } from '../flows/ModalSlotFlow';
import { CacheClearModal } from '../modals/CacheClearModal';
import { LanguageSelectModal } from '../modals/LanguageSelectModal';
import { Modal } from '../modals/Modal';

const NATIVE_CACHE_STATS_INTERVAL_MS = 1000;

export interface SettingsViewModel {
	atollaStats: AtollaStatsConnection;
	audioMuse: AudioMuseConnection;
	clock: Clock;
	connectionMode: ConnectionMode;
	devTools?: DevTools;
	downloadService: DownloadService;
	lidarr: LidarrConnection;
	logoColorCheckService: LogoColorCheckService;
	lyricsService: LyricsService;
	modalSlot: DetachedSlot;
	paletteService: ArtworkPaletteService;
	playbackOrchestrator: PlaybackOrchestrator;
	playbackReporting: PlaybackReportingConnection;
	preferences: Preferences;
	sessionController: SessionController;
	toastService: ToastService;
	visible: boolean;
}

interface SettingsViewState {
	imageCacheDiskBytes: number | null;
	imageCacheDiskCount: number;
	imageCategoryCounts: Record<string, number>;
	lyricsCachedCount: number;
	revision: number;
	trackCacheCachedCount: number;
	waveformCount: number;
}

export class SettingsView extends StatefulComponent<SettingsViewModel, SettingsViewState> {
	private statsInterval?: ReturnType<typeof setInterval>;

	state: SettingsViewState = {
		imageCacheDiskBytes: null,
		imageCacheDiskCount: 0,
		imageCategoryCounts: {},
		lyricsCachedCount: 0,
		revision: 0,
		trackCacheCachedCount: 0,
		waveformCount: 0,
	};

	onCreate(): void {
		this.registerDisposable(this.viewModel.preferences.subscribe(this.bump));
		this.registerDisposable(this.viewModel.clock.subscribe(this.bump));
		this.registerDisposable(this.viewModel.downloadService.subscribe(this.bump));
		this.registerDisposable(this.viewModel.lidarr.subscribe(this.bump));
		if (this.viewModel.visible) {
			this.startStatsPolling();
		}
	}

	onDestroy(): void {
		this.stopStatsPolling();
	}

	onRender(): void {
		if (!this.viewModel.visible) {
			return;
		}
		const serverName = this.viewModel.sessionController.serverName() ?? '';
		const serverUrl = this.viewModel.sessionController.serverUrl();
		const isHttpServer = typeof serverUrl === 'string' && /^http:\/\//i.test(serverUrl);
		const selectedCardSize = this.viewModel.preferences.cardSize ?? DEFAULT_CARD_SIZE;
		const selectedTrackCacheLimit =
			this.viewModel.preferences.trackCacheMaxTracks ?? DEFAULT_TRACK_CACHE_MAX_TRACKS;
		const selectedImageCacheSize =
			this.viewModel.preferences.imageCacheMaxBytes ?? DEFAULT_IMAGE_CACHE_MAX_BYTES;
		const selectedOnThisDayLookahead =
			this.viewModel.preferences.onThisDayLookaheadDays ?? DEFAULT_ON_THIS_DAY_LOOKAHEAD_DAYS;
		const selectedLanguage = this.viewModel.preferences.language ?? DEFAULT_LANGUAGE;
		const debugLoggingEnabled = this.viewModel.preferences.debugLoggingEnabled;
		const downloadedTrackCount = this.viewModel.downloadService.getDownloadedTrackCount();
		const downloadedSizeBytes = this.viewModel.downloadService.getTotalDownloadedSizeBytes();
		const { imageCacheDiskBytes, imageCacheDiskCount } = this.state;

		<layout style={styles.viewRoot}>
			<scroll style={styles.scroll}>
				<view style={styles.root}>
					<label style={styles.sectionTitle} value={Strings.settingsSectionAppearance()} />
					<view style={styles.section}>
						<view style={styles.settingRow}>
							<label style={styles.settingLabel} value={Strings.settingsAnimations()} />
							<Toggle
								accessibilityId='settings-animations-toggle'
								enabled={this.viewModel.preferences.animationsEnabled}
								onToggle={this.handleAnimationsToggle}
							/>
						</view>
						<view style={styles.settingRow}>
							<label style={styles.settingLabel} value={Strings.settingsReadableLogos()} />
							<Toggle
								accessibilityId='settings-readable-logos-toggle'
								enabled={this.viewModel.preferences.readableLogosEnabled}
								onToggle={this.handleReadableLogosToggle}
							/>
						</view>
						<view style={styles.settingRow}>
							<label style={styles.settingLabel} value={Strings.settingsSeasonalEasterEggs()} />
							<Toggle
								accessibilityId='settings-seasonal-easter-eggs-toggle'
								enabled={this.viewModel.preferences.seasonalEasterEggsEnabled}
								onToggle={this.handleSeasonalEasterEggsToggle}
							/>
						</view>
						<SelectOption
							accessibilityId='settings-card-size'
							formatValue={formatCardSizeLabel}
							label={Strings.settingsCardSize()}
							onSelect={this.handleCardSizeSelect}
							options={CARD_SIZE_OPTIONS}
							selectedValue={selectedCardSize}
						/>
					</view>

					<label style={styles.sectionTitle} value={Strings.settingsSectionAuth()} />
					<view style={styles.section}>
						{isHttpServer && (
							<view style={styles.httpWarningCallout}>
								<label
									numberOfLines={0}
									style={styles.httpWarningCalloutText}
									value={Strings.settingsHttpWarning()}
								/>
							</view>
						)}
						<view style={styles.settingRow}>
							<label style={styles.authFieldLabel} value={Strings.settingsServerName()} />
							<view style={styles.authFieldInputContainerReadOnly}>
								<textfield
									accessibilityId='settings-jellyfin-server-name-input'
									accessibilityLabel='settings-jellyfin-server-name-input'
									enabled={false}
									font={theme.text.main.font}
									style={styles.authFieldInputReadOnly}
									value={serverName}
								/>
							</view>
						</view>
						<view style={styles.settingRow}>
							<label style={styles.authFieldLabel} value={Strings.settingsDeviceId()} />
							<view style={styles.authFieldInputContainerReadOnly}>
								<textfield
									accessibilityId='settings-jellyfin-device-id-input'
									accessibilityLabel='settings-jellyfin-device-id-input'
									enabled={false}
									font={theme.text.main.font}
									style={styles.authFieldInputReadOnly}
									value={this.viewModel.sessionController.defaultDeviceId()}
								/>
							</view>
						</view>
						<view style={styles.settingRow}>
							<label style={styles.authFieldLabel} value={Strings.settingsDeviceName()} />
							<view style={styles.authFieldInputContainer}>
								<textfield
									accessibilityId='settings-jellyfin-device-name-input'
									accessibilityLabel='settings-jellyfin-device-name-input'
									font={theme.text.main.font}
									onChange={this.handleDeviceNameInputChange}
									placeholder={
										this.viewModel.sessionController.defaultDeviceName() ||
										Strings.settingsDeviceNamePlaceholder()
									}
									style={styles.authFieldInput}
									value={this.viewModel.preferences.jellyfinClientDeviceName ?? ''}
								/>
							</view>
						</view>
						<Button
							accessibilityId='settings-logout'
							label={Strings.settingsLogoutButton()}
							onTap={this.handleLogoutPress}
						/>
					</view>

					<label style={styles.sectionTitle} value={Strings.settingsSectionCache()} />
					<view style={styles.section}>
						<SelectOption
							accessibilityId='settings-image-cache-size'
							formatValue={formatCacheSizeLabel}
							label={Strings.settingsImageCacheSize()}
							onSelect={this.handleImageCacheSelect}
							options={IMAGE_CACHE_SIZE_OPTIONS}
							selectedValue={selectedImageCacheSize}
						/>
						{imageCacheDiskCount != null && imageCacheDiskBytes != null && (
							<label
								accessibilityId='settings-disk-cache-usage'
								accessibilityLabel='settings-disk-cache-usage'
								style={styles.paletteStatus}
								value={Strings.imagesOnDisk(imageCacheDiskCount, formatBytes(imageCacheDiskBytes))}
							/>
						)}
						<SelectOption
							accessibilityId='settings-track-cache-limit'
							label={Strings.settingsPlayQueueCachedTracks()}
							onSelect={this.handleTrackCacheLimitSelect}
							options={TRACK_CACHE_LIMIT_OPTIONS}
							selectedValue={selectedTrackCacheLimit}
						/>
						<Button
							accessibilityId='settings-cache-clear'
							label={Strings.settingsClearCacheButton()}
							onTap={this.handleClearCachePress}
						/>
					</view>

					<label style={styles.sectionTitle} value={Strings.settingsSectionDebug()} />
					<view style={styles.section}>
						<view style={styles.settingRow}>
							<label style={styles.settingLabel} value={Strings.settingsDebugLogging()} />
							<Toggle
								accessibilityId='settings-debug-logging-toggle'
								enabled={debugLoggingEnabled}
								onToggle={this.handleDebugLoggingToggle}
							/>
						</view>
						{debugLoggingEnabled && (
							<Button
								accessibilityId='settings-debug-log-share'
								label={Strings.settingsDebugLogShareButton()}
								onTap={this.handleShareDebugLogPress}
							/>
						)}
						{debugLoggingEnabled && (
							<Button
								accessibilityId='settings-debug-log-clear'
								label={Strings.settingsDebugLogClearButton()}
								onTap={this.handleClearDebugLogPress}
							/>
						)}
					</view>

					<label style={styles.sectionTitle} value={Strings.settingsSectionDownloads()} />
					<view style={styles.section}>
						<view style={styles.settingRow}>
							<label style={styles.settingLabel} value={Strings.settingsDownloadOnWifi()} />
							<Toggle
								accessibilityId='settings-download-on-wifi-toggle'
								enabled={this.viewModel.preferences.downloadOnWifiOnly}
								onToggle={this.handleDownloadOnWifiToggle}
							/>
						</view>
						<view style={styles.settingRow}>
							<label style={styles.settingLabel} value={Strings.settingsIncludeLyrics()} />
							<Toggle
								accessibilityId='settings-include-lyrics-toggle'
								enabled={this.viewModel.preferences.includeLyricsInDownloads}
								onToggle={this.handleIncludeLyricsToggle}
							/>
						</view>
						<label
							accessibilityId='settings-downloaded-track-count'
							accessibilityLabel='settings-downloaded-track-count'
							style={styles.trackCacheCountLabel}
							value={Strings.tracksDownloaded(
								downloadedTrackCount ?? 0,
								formatBytes(downloadedSizeBytes ?? 0),
							)}
						/>
						<Button
							accessibilityId='settings-downloads-delete-all'
							label={Strings.settingsDeleteAllDownloadsButton()}
							onTap={this.handleClearDownloadsPress}
						/>
					</view>

					<label style={styles.sectionTitle} value={Strings.settingsSectionHome()} />
					<view style={styles.section}>
						<SelectOption
							accessibilityId='settings-on-this-day-lookahead'
							label={Strings.settingsOnThisDayLookahead()}
							onSelect={this.handleOnThisDayLookaheadSelect}
							options={ON_THIS_DAY_LOOKAHEAD_OPTIONS}
							selectedValue={selectedOnThisDayLookahead}
						/>
						{this.viewModel.lidarr.connected() !== null && (
							<SelectOption
								accessibilityId='settings-upcoming-limit'
								label={Strings.settingsUpcomingLimit()}
								onSelect={this.handleUpcomingLimitSelect}
								options={UPCOMING_LIMIT_OPTIONS}
								selectedValue={this.viewModel.preferences.upcomingLimit}
							/>
						)}
					</view>

					<IntegrationsSection
						animationsEnabled={this.viewModel.preferences.animationsEnabled}
						atollaStats={this.viewModel.atollaStats}
						audioMuse={this.viewModel.audioMuse}
						connectionMode={this.viewModel.connectionMode}
						language={selectedLanguage}
						lidarr={this.viewModel.lidarr}
						modalSlot={this.viewModel.modalSlot}
						playbackReporting={this.viewModel.playbackReporting}
					/>

					<label style={styles.sectionTitle} value={Strings.settingsSectionLanguage()} />
					<view style={styles.section}>
						<Button
							accessibilityId='settings-language-selector'
							label={getLanguageLabel(selectedLanguage)}
							onTap={this.handleLanguagePress}
						/>
					</view>

					<label style={styles.sectionTitle} value={Strings.settingsSectionVersion()} />
					<view style={styles.section}>
						<label
							accessibilityId='settings-app-version'
							accessibilityLabel='settings-app-version'
							style={styles.versionLabel}
							value={version}
						/>
					</view>

					<DevToolsSection
						clock={this.viewModel.clock}
						date={localDateKey(this.viewModel.clock.today())}
						devTools={this.viewModel.devTools}
						language={selectedLanguage}
						modalSlot={this.viewModel.modalSlot}
						sessionController={this.viewModel.sessionController}
					/>
				</view>
			</scroll>
		</layout>;
	}

	onViewModelUpdate(prevViewModel?: SettingsViewModel): void {
		if (!prevViewModel) {
			return;
		}
		if (prevViewModel.visible === this.viewModel.visible) {
			return;
		}
		if (this.viewModel.visible) {
			this.startStatsPolling();
		} else {
			this.stopStatsPolling();
		}
	}

	private applyTrackCacheLimit(maxTracks: number): void {
		if (!Number.isFinite(maxTracks) || maxTracks <= 0) {
			return;
		}
		try {
			setAtollaTrackCacheMaxTracks(maxTracks);
		} catch {
			// native track cache limit unavailable on non-Android targets
		}
	}

	private bump = (): void => {
		this.setState({
			revision: this.state.revision + 1,
		});
	};

	private handleAnimationsToggle = (enabled: boolean): void => {
		void this.viewModel.preferences.setAnimationsEnabled(enabled);
	};

	private handleCacheClearCancel = (): void => {
		closeSlot(this.viewModel.modalSlot);
	};

	private handleCacheClearConfirm = (selection: ClearCacheSelection): void => {
		const categories: Array<string> = [];
		if (selection.albumArt) categories.push('album_art', 'album_art_thumb', 'album_art_palette');
		if (selection.albumArtBlurred) categories.push('album_art_blurred');
		if (selection.artistImage) categories.push('artist_image', 'artist_image_thumb');
		if (selection.artistLogo) categories.push('artist_logo');
		if (selection.genreImage) categories.push('genre_art');
		if (selection.playlistImage) categories.push('playlist_image', 'playlist_image_thumb');

		try {
			clearAtollaNativeCacheCategories(categories);
		} catch {
			// native clear unavailable on non-Android targets
		}

		if (selection.tracks) {
			try {
				clearAtollaTrackCache();
			} catch {
				// native track cache clear unavailable on non-Android targets
			}
			this.viewModel.playbackOrchestrator.resetForTrackCacheCleared();
		}

		if (selection.albumArt) {
			void this.viewModel.paletteService.clearAll();
			try {
				clearAtollaNativeCacheCategories([
					'album_art_palette',
				]);
			} catch {
				// native clear unavailable on non-Android targets
			}
		}

		if (selection.artistLogo) {
			void this.viewModel.logoColorCheckService.clearAll();
		}

		if (selection.waveformData) {
			this.viewModel.playbackOrchestrator.clearWaveformData();
			this.refreshWaveformCount();
		}

		if (selection.lyrics) {
			void this.viewModel.lyricsService.clearAll().then(() => this.refreshLyricsCachedCount());
		}

		this.refreshNativeCacheStats();
		this.refreshTrackCachedCount();
		closeSlot(this.viewModel.modalSlot);
		this.viewModel.toastService.show({
			message: Strings.settingsCacheClearedToast(),
			variant: ToastTypes.success,
		});
	};

	private handleCardSizeSelect = (size: CardSize): void => {
		void this.viewModel.preferences.setCardSize(size);
	};

	private handleClearCachePress = (): void => {
		const counts = this.state.imageCategoryCounts;

		openSlot(this.viewModel.modalSlot, () => {
			<CacheClearModal
				animationsEnabled={this.viewModel.preferences.animationsEnabled}
				counts={{
					albumArt: (counts.album_art ?? 0) + (counts.album_art_thumb ?? 0),
					albumArtBlurred: counts.album_art_blurred ?? 0,
					artistImage: (counts.artist_image ?? 0) + (counts.artist_image_thumb ?? 0),
					artistLogo: counts.artist_logo ?? 0,
					genreImage: counts.genre_art ?? 0,
					lyrics: this.state.lyricsCachedCount,
					playlistImage: (counts.playlist_image ?? 0) + (counts.playlist_image_thumb ?? 0),
					tracks: this.state.trackCacheCachedCount,
					waveformData: this.state.waveformCount,
				}}
				onCancel={this.handleCacheClearCancel}
				onConfirm={this.handleCacheClearConfirm}
			/>;
		});
	};

	private handleClearDebugLogPress = (): void => {
		Logger.clearLog();
		this.viewModel.toastService.show({
			message: Strings.settingsDebugLogClearedToast(),
			variant: ToastTypes.success,
		});
	};

	private handleClearDownloadsCancel = (): void => {
		closeSlot(this.viewModel.modalSlot);
	};

	private handleClearDownloadsConfirm = (): void => {
		this.viewModel.downloadService.removeAllDownloads();
		closeSlot(this.viewModel.modalSlot);
	};

	private handleClearDownloadsPress = (): void => {
		openSlot(this.viewModel.modalSlot, () => {
			<Modal
				animationsEnabled={this.viewModel.preferences.animationsEnabled}
				body={Strings.settingsDeleteAllDownloadsConfirm()}
				cancelAccessibilityId='settings-downloads-clear-cancel'
				confirmAccessibilityId='settings-downloads-clear-confirm'
				modalAccessibilityId='settings-downloads-clear-modal'
				onClose={this.handleClearDownloadsCancel}
				onConfirm={this.handleClearDownloadsConfirm}
				title={Strings.settingsDeleteAllDownloadsButton()}
			/>;
		});
	};

	private handleDebugLoggingToggle = (enabled: boolean): void => {
		void this.viewModel.preferences.setDebugLoggingEnabled(enabled);
		Logger.setEnabled(enabled);
	};

	private handleDeviceNameInputChange = (value: unknown): void => {
		const name = normalizeInputValue(value);
		void this.viewModel.preferences.setJellyfinClientDeviceName(name);
		this.viewModel.sessionController.applyDeviceName(name);
	};

	private handleDownloadOnWifiToggle = (enabled: boolean): void => {
		void this.viewModel.preferences.setDownloadOnWifiOnly(enabled);
	};

	private handleImageCacheSelect = (bytes: number): void => {
		void this.viewModel.preferences.setImageCacheMaxBytes(bytes);
		try {
			setAtollaImageLoaderDiskCacheMaxBytes(bytes);
		} catch {
			// native disk cache unavailable on non-Android targets
		}
	};

	private handleIncludeLyricsToggle = (enabled: boolean): void => {
		void this.viewModel.preferences.setIncludeLyricsInDownloads(enabled);
	};

	private handleLanguageCancel = (): void => {
		closeSlot(this.viewModel.modalSlot);
	};

	private handleLanguagePress = (): void => {
		const selectedLanguage = this.viewModel.preferences.language ?? DEFAULT_LANGUAGE;
		openSlot(this.viewModel.modalSlot, () => {
			<LanguageSelectModal
				onCancel={this.handleLanguageCancel}
				onSelect={this.handleLanguageSelect}
				selectedLanguage={selectedLanguage}
			/>;
		});
	};

	private handleLanguageSelect = (code: LanguageCode): void => {
		applyLanguage(code, Strings);
		void this.viewModel.preferences.setLanguage(code);
		closeSlot(this.viewModel.modalSlot);
	};

	private handleLogoutCancel = (): void => {
		closeSlot(this.viewModel.modalSlot);
	};

	private handleLogoutConfirm = (): void => {
		this.viewModel.sessionController.logout();
		closeSlot(this.viewModel.modalSlot);
	};

	private handleLogoutPress = (): void => {
		openSlot(this.viewModel.modalSlot, () => {
			<Modal
				animationsEnabled={this.viewModel.preferences.animationsEnabled}
				body={Strings.settingsLogoutConfirm()}
				cancelAccessibilityId='settings-logout-cancel'
				confirmAccessibilityId='settings-logout-confirm'
				modalAccessibilityId='settings-logout-modal'
				onClose={this.handleLogoutCancel}
				onConfirm={this.handleLogoutConfirm}
				title={Strings.settingsLogoutButton()}
			/>;
		});
	};

	private handleOnThisDayLookaheadSelect = (days: number): void => {
		void this.viewModel.preferences.setOnThisDayLookaheadDays(days);
	};

	private handleReadableLogosToggle = (enabled: boolean): void => {
		void this.viewModel.preferences.setReadableLogosEnabled(enabled);
	};

	private handleSeasonalEasterEggsToggle = (enabled: boolean): void => {
		void this.viewModel.preferences.setSeasonalEasterEggsEnabled(enabled);
	};

	private handleShareDebugLogPress = (): void => {
		Logger.shareLog();
	};

	private handleTrackCacheLimitSelect = (count: number): void => {
		void this.viewModel.preferences.setTrackCacheMaxTracks(count);
		this.applyTrackCacheLimit(count);
		this.refreshTrackCachedCount();
	};

	private handleUpcomingLimitSelect = (limit: number): void => {
		void this.viewModel.preferences.setUpcomingLimit(limit);
	};

	private refreshNativeCacheStats(): void {
		try {
			// scan walks the whole image disk cache, so it runs on a native background thread and
			// delivers results via this callback, never blocking the JS thread
			requestAtollaImageLoaderDiskCacheStats((diskCount, diskBytes, categoryCountsJson) => {
				if (this.isDestroyed()) return;
				let imageCategoryCounts: Record<string, number> = this.state.imageCategoryCounts;
				try {
					imageCategoryCounts = JSON.parse(categoryCountsJson) as Record<string, number>;
				} catch {
					// leave existing counts on parse failure
				}
				if (
					diskBytes === this.state.imageCacheDiskBytes &&
					diskCount === this.state.imageCacheDiskCount &&
					countsEqual(imageCategoryCounts, this.state.imageCategoryCounts)
				) {
					return;
				}
				this.setState({
					imageCacheDiskBytes: diskBytes,
					imageCacheDiskCount: diskCount,
					imageCategoryCounts,
				});
			});
		} catch {
			// native cache stats unavailable on non-Android targets
		}
	}

	private refreshLyricsCachedCount(): void {
		void this.viewModel.lyricsService.cachedCount().then((count) => {
			if (this.isDestroyed() || count === this.state.lyricsCachedCount) {
				return;
			}
			this.setState({
				lyricsCachedCount: count,
			});
		});
	}

	private refreshTrackCachedCount(): void {
		let count = 0;
		try {
			count = getAtollaTrackCacheEntryCount();
		} catch {
			// native track cache count unavailable on non-Android targets
		}
		if (count === this.state.trackCacheCachedCount) {
			return;
		}
		this.setState({
			trackCacheCachedCount: count,
		});
	}

	private refreshWaveformCount(): void {
		void this.viewModel.playbackOrchestrator.countWaveforms().then((count) => {
			if (this.isDestroyed() || count === this.state.waveformCount) {
				return;
			}
			this.setState({
				waveformCount: count,
			});
		});
	}

	private startStatsPolling(): void {
		this.refreshNativeCacheStats();
		this.refreshTrackCachedCount();
		this.refreshLyricsCachedCount();
		this.refreshWaveformCount();
		if (this.statsInterval != null) {
			return;
		}
		this.statsInterval = setInterval(() => {
			this.refreshNativeCacheStats();
		}, NATIVE_CACHE_STATS_INTERVAL_MS);
	}

	private stopStatsPolling(): void {
		if (this.statsInterval != null) {
			clearInterval(this.statsInterval);
			this.statsInterval = undefined;
		}
	}
}

function countsEqual(a: Record<string, number>, b: Record<string, number>): boolean {
	if (a === b) {
		return true;
	}
	const keys = Object.keys(a);
	if (keys.length !== Object.keys(b).length) {
		return false;
	}
	return keys.every((key) => a[key] === b[key]);
}

function getLanguageLabel(code: LanguageCode): string {
	const opt = LANGUAGE_OPTIONS.find((o) => o.code === code);
	return opt != null ? `${opt.flag}  ${opt.name}` : code;
}

function formatCacheSizeLabel(bytes: number): string {
	if (bytes <= 0) return Strings.none();
	return `${bytes / GB} GB`;
}

function formatCardSizeLabel(size: CardSize): string {
	return size === CardSizes.small
		? Strings.settingsCardSizeSmall()
		: Strings.settingsCardSizeRegular();
}

function formatBytes(bytes: number): string {
	if (bytes === 0) return '0 MB';
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	if (bytes < GB) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	return `${(bytes / GB).toFixed(2)} GB`;
}

function normalizeInputValue(value: unknown): string {
	if (typeof value === 'string') {
		return value;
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

		const raw =
			candidate.nativeEvent?.text ??
			candidate.nativeEvent?.value ??
			candidate.query ??
			candidate.text ??
			candidate.value;
		if (typeof raw === 'string') {
			return raw;
		}
	}

	if (value == null) {
		return '';
	}

	return String(value);
}

function authFieldContainer(backgroundColor: string): Style<View> {
	return new Style<View>({
		backgroundColor,
		borderRadius: theme.radius.pill,
		flexBasis: 0,
		flexGrow: 65,
		marginLeft: theme.scale(10),
		padding: theme.padding.pill,
	});
}

const styles = {
	authFieldInput: new Style<TextField>({
		...theme.text.main,
		marginLeft: theme.scale(10),
		width: '100%',
	}),
	authFieldInputContainer: authFieldContainer(theme.colors.bgAccent),
	authFieldInputContainerReadOnly: authFieldContainer(theme.colors.bgRaised),
	authFieldInputReadOnly: new Style<TextField>({
		...theme.text.main,
		color: theme.colors.muted,
		marginLeft: theme.scale(10),
		width: '100%',
	}),
	authFieldLabel: new Style<Label>({
		...theme.text.sub,
		flexBasis: 0,
		flexGrow: 35,
		marginLeft: theme.scale(4),
	}),
	httpWarningCallout: new Style<View>({
		backgroundColor: withAlpha(theme.colors.warning, 0.12),
		borderRadius: theme.radius.default,
		marginBottom: theme.scale(12),
		padding: theme.scale(12),
	}),
	httpWarningCalloutText: new Style<Label>({
		...theme.text.sub,
		color: theme.colors.warning,
	}),
	paletteStatus: new Style<Label>({
		...theme.text.sub,
		marginBottom: theme.scale(10),
		marginLeft: theme.scale(4),
		marginTop: theme.scale(12),
	}),
	root: new Style<View>({
		marginTop: theme.scale(12),
		paddingLeft: theme.scale(8),
		paddingRight: theme.scale(8),
		width: '100%',
	}),
	scroll: new Style<ScrollView>({
		backgroundColor: theme.colors.bg,
		flexGrow: 1,
		paddingBottom: theme.padding.scrollBottom,
		paddingTop: theme.padding.scrollHeader(null),
		width: '100%',
	}),
	section: new Style<View>({
		marginBottom: theme.scale(16),
		marginTop: theme.scale(8),
	}),
	sectionTitle: new Style<Label>({
		...theme.text.mutedHeader,
		letterSpacing: 1,
		marginBottom: theme.scale(4),
		marginLeft: theme.scale(4),
		marginRight: theme.scale(4),
		marginTop: theme.scale(4),
	}),
	settingLabel: new Style<Label>({
		...theme.text.sub,
		flexBasis: 0,
		flexGrow: 1,
		marginLeft: theme.scale(4),
	}),
	settingRow: new Style<Layout>({
		alignItems: 'center',
		flexDirection: 'row',
		marginBottom: theme.scale(8),
	}),
	trackCacheCountLabel: new Style<Label>({
		...theme.text.sub,
		marginBottom: theme.scale(16),
		marginLeft: theme.scale(4),
	}),
	versionLabel: new Style<Label>({
		...theme.text.sub,
		color: theme.colors.muted,
		marginLeft: theme.scale(4),
	}),
	viewRoot: new Style<Layout>({
		flexGrow: 1,
		width: '100%',
	}),
};

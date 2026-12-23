import 'jasmine/src/jasmine';
import { AtollaStatsClient } from 'atolla_app/src/integrations/atolla-stats/Client';
import { AtollaStatsConnection } from 'atolla_app/src/integrations/atolla-stats/Connection';
import { AudioMuseClient } from 'atolla_app/src/integrations/audiomuse/Client';
import { AudioMuseConnection } from 'atolla_app/src/integrations/audiomuse/Connection';
import { LidarrClient } from 'atolla_app/src/integrations/lidarr/Client';
import { LidarrConnection } from 'atolla_app/src/integrations/lidarr/Connection';
import { UpcomingService } from 'atolla_app/src/integrations/lidarr/UpcomingService';
import { PlaybackReportingClient } from 'atolla_app/src/integrations/playback-reporting/Client';
import { PlaybackReportingConnection } from 'atolla_app/src/integrations/playback-reporting/Connection';
import { CardSizes, type ConnectionMode, ConnectionModes } from 'atolla_app/src/models/App';
import Strings from 'atolla_app/src/Strings';
import type { ArtworkPaletteService } from 'atolla_app/src/services/ArtworkPaletteService';
import { LogoColorCheckService } from 'atolla_app/src/services/LogoColorCheckService';
import type { LyricsService } from 'atolla_app/src/services/LyricsService';
import type { PlaybackOrchestrator } from 'atolla_app/src/services/PlaybackOrchestrator';
import { SessionController } from 'atolla_app/src/services/SessionController';
import { ToastService } from 'atolla_app/src/services/ToastService';
import { Clock } from 'atolla_app/src/stores/Clock';
import { Preferences } from 'atolla_app/src/stores/Preferences';
import { SettingsView, type SettingsViewModel } from 'atolla_app/src/ui/views/SettingsView';
import { Logger } from 'atolla_core/src/services/Logger';
import { InMemoryKeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import type { DownloadService } from 'atolla_player/src/services/DownloadService';
import type { HttpTransport } from 'atolla_sync/src/api/Transport';
import { componentGetElements } from 'foundation/test/util/componentGetElements';
import { elementTypeFind } from 'foundation/test/util/elementTypeFind';
import { untilRenderComplete } from 'foundation/test/util/untilRenderComplete';
import { Component } from 'valdi_core/src/Component';
import { DetachedSlot } from 'valdi_core/src/slot/DetachedSlot';
import { DetachedSlotRenderer } from 'valdi_core/src/slot/DetachedSlotRenderer';
import { IRenderedElementViewClass } from 'valdi_test/test/IRenderedElementViewClass';
import { valdiIt } from 'valdi_test/test/JSXTestUtils';
import { editTextEvent, touchEvent } from '../util/testEvents';

// wrapper that renders the settings view alongside a DetachedSlotRenderer so slot-rendered modals
// appear in the same component tree as the main view
class SettingsViewWithSlot extends Component<SettingsViewModel> {
	private slot = new DetachedSlot();

	onRender() {
		<view>
			<SettingsView {...this.viewModel} modalSlot={this.slot} />
			<DetachedSlotRenderer detachedSlot={this.slot} />
		</view>;
	}
}

function mockPreferences() {
	return new Preferences({
		fetchString: () => Promise.reject(new Error()),
		storeString: () => Promise.resolve(),
	});
}

interface SessionCalls {
	applyDeviceName: Array<string>;
	expireSession: number;
	logout: number;
	requestModeChange: Array<ConnectionMode>;
}

function makeSessionController(info?: {
	connectionMode?: ConnectionMode;
	defaultDeviceId?: string;
	defaultDeviceName?: string;
	serverName?: string;
	serverUrl?: string;
}): {
	calls: SessionCalls;
	controller: SessionController;
} {
	const calls: SessionCalls = {
		applyDeviceName: [],
		expireSession: 0,
		logout: 0,
		requestModeChange: [],
	};
	const controller = new SessionController();
	controller.register({
		applyDeviceName: (value) => calls.applyDeviceName.push(value),
		connectionMode: () => info?.connectionMode ?? ConnectionModes.online,
		defaultDeviceId: () => info?.defaultDeviceId ?? 'atolla-test',
		defaultDeviceName: () => info?.defaultDeviceName ?? 'Pixel 9 Pro',
		expireSession: () => {
			calls.expireSession += 1;
		},
		logout: () => {
			calls.logout += 1;
		},
		requestModeChange: (mode) => {
			calls.requestModeChange.push(mode);
			return Promise.resolve(true);
		},
		serverName: () => info?.serverName ?? '',
		serverUrl: () => info?.serverUrl ?? '',
	});
	return {
		calls,
		controller,
	};
}

function makeDownloadService(overrides?: Partial<DownloadService>): DownloadService {
	return {
		getDownloadedTrackCount: () => 0,
		getTotalDownloadedSizeBytes: () => 0,
		removeAllDownloads: () => {},
		subscribe: () => () => {},
		...overrides,
	} as unknown as DownloadService;
}

function makePlaybackOrchestrator(overrides?: Partial<PlaybackOrchestrator>): PlaybackOrchestrator {
	return {
		clearWaveformData: () => {},
		countWaveforms: () => Promise.resolve(0),
		resetForTrackCacheCleared: () => {},
		...overrides,
	} as unknown as PlaybackOrchestrator;
}

const paletteServiceStub = {
	clearAll: () => Promise.resolve(),
} as unknown as ArtworkPaletteService;

const lyricsServiceStub = {
	cachedCount: () => Promise.resolve(0),
	clearAll: () => Promise.resolve(),
} as unknown as LyricsService;

const lidarrServer: HttpTransport = {
	get: () =>
		Promise.resolve({
			body: new TextEncoder().encode('{"appName":"Lidarr"}'),
			headers: {},
			statusCode: 200,
		}),
	post: () => Promise.reject(new Error('unused')),
	put: () => Promise.reject(new Error('unused')),
};

function makeLidarr(): LidarrConnection {
	return new LidarrConnection({
		createClient: (url, apiKey) => new LidarrClient(lidarrServer, url, apiKey),
		store: new InMemoryKeyValueStore(),
		upcoming: new UpcomingService(new InMemoryKeyValueStore()),
	});
}

const playbackReportingServer: HttpTransport = {
	get: () => Promise.reject(new Error('unused')),
	post: () =>
		Promise.resolve({
			body: new TextEncoder().encode('[]'),
			headers: {},
			statusCode: 200,
		}),
	put: () => Promise.reject(new Error('unused')),
};

function makePlaybackReporting(): PlaybackReportingConnection {
	return new PlaybackReportingConnection({
		createClient: () =>
			new PlaybackReportingClient(playbackReportingServer, 'http://jellyfin.local:8096', 'auth'),
		store: new InMemoryKeyValueStore(),
	});
}

const atollaStatsServer: HttpTransport = {
	get: () =>
		Promise.resolve({
			body: new TextEncoder().encode('{"code":200,"message":"Token valid.","valid":true}'),
			headers: {},
			statusCode: 200,
		}),
	post: () => Promise.reject(new Error('unused')),
	put: () => Promise.reject(new Error('unused')),
};

function makeAtollaStats(): AtollaStatsConnection {
	return new AtollaStatsConnection({
		createClient: (url, token, onUnauthorized) =>
			new AtollaStatsClient(atollaStatsServer, url, token, onUnauthorized),
		showToast: () => {},
		store: new InMemoryKeyValueStore(),
	});
}

const audioMuseServer: HttpTransport = {
	get: () =>
		Promise.resolve({
			body: new TextEncoder().encode('{"app_version":"v1.0.0"}'),
			headers: {},
			statusCode: 200,
		}),
	post: () => Promise.reject(new Error('unused')),
	put: () => Promise.reject(new Error('unused')),
};

function makeAudioMuse(): AudioMuseConnection {
	return new AudioMuseConnection({
		createClient: (url, token) => new AudioMuseClient(audioMuseServer, url, token, () => 'user-1'),
		downloadedTracks: () => [],
		store: new InMemoryKeyValueStore(),
	});
}

function makeViewModel(overrides?: Partial<SettingsViewModel>): SettingsViewModel {
	return {
		atollaStats: makeAtollaStats(),
		audioMuse: makeAudioMuse(),
		clock: new Clock(),
		connectionMode: ConnectionModes.online,
		downloadService: makeDownloadService(),
		lidarr: makeLidarr(),
		logoColorCheckService: new LogoColorCheckService(new InMemoryKeyValueStore(), () =>
			Promise.resolve(null),
		),
		lyricsService: lyricsServiceStub,
		modalSlot: new DetachedSlot(),
		paletteService: paletteServiceStub,
		playbackOrchestrator: makePlaybackOrchestrator(),
		playbackReporting: makePlaybackReporting(),
		preferences: mockPreferences(),
		sessionController: makeSessionController().controller,
		toastService: new ToastService(),
		visible: true,
		...overrides,
	};
}

describe('SettingsView', () => {
	// all four tabs mount at first authed paint; a hidden settings tab must not render its whole
	// tree (or run its stats poll) every second in the background
	valdiIt('renders nothing while hidden', async (driver) => {
		const viewModel = makeViewModel({
			visible: false,
		});
		const component = driver.renderComponent(SettingsView, viewModel, undefined);

		expect(
			elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View).length,
		).toBe(0);
	});

	valdiIt(
		'renders the server name from the session controller in a disabled field',
		async (driver) => {
			const viewModel = makeViewModel({
				sessionController: makeSessionController({
					serverName: 'Living Room Server',
				}).controller,
			});
			const component = driver.renderComponent(SettingsView, viewModel, undefined);

			const serverNameField = elementTypeFind(
				componentGetElements(component),
				IRenderedElementViewClass.TextField,
			).find(
				(field) =>
					field.getAttribute('accessibilityLabel') === 'settings-jellyfin-server-name-input',
			);

			expect(serverNameField?.getAttribute('value')).toBe('Living Room Server');
			expect(serverNameField?.getAttribute('enabled')).toBe(false);
		},
	);

	valdiIt(
		'writes the device name to preferences and applies it via the session controller',
		async (driver) => {
			const preferences = mockPreferences();
			const { calls, controller } = makeSessionController();
			const viewModel = makeViewModel({
				preferences,
				sessionController: controller,
			});
			const component = driver.renderComponent(SettingsView, viewModel, undefined);

			elementTypeFind(componentGetElements(component), IRenderedElementViewClass.TextField)
				.find(
					(field) =>
						field.getAttribute('accessibilityLabel') === 'settings-jellyfin-device-name-input',
				)
				?.getAttribute('onChange')?.(editTextEvent('iPad Pro'));

			expect(preferences.jellyfinClientDeviceName).toBe('iPad Pro');
			expect(calls.applyDeviceName).toEqual([
				'iPad Pro',
			]);
		},
	);

	valdiIt('shows the minted device id as a read-only field', async (driver) => {
		const { controller } = makeSessionController({
			defaultDeviceId: 'atolla-9f3a1c',
		});
		const viewModel = makeViewModel({
			sessionController: controller,
		});
		const component = driver.renderComponent(SettingsView, viewModel, undefined);

		const deviceIdField = elementTypeFind(
			componentGetElements(component),
			IRenderedElementViewClass.TextField,
		).find(
			(field) => field.getAttribute('accessibilityLabel') === 'settings-jellyfin-device-id-input',
		);

		expect(deviceIdField?.getAttribute('value')).toBe('atolla-9f3a1c');
		expect(deviceIdField?.getAttribute('enabled')).toBe(false);
	});

	valdiIt('writes the selected card size to preferences', async (driver) => {
		const preferences = mockPreferences();
		const viewModel = makeViewModel({
			preferences,
		});
		const component = driver.renderComponent(SettingsView, viewModel, undefined);

		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'settings-card-size-dropdown')
			?.getAttribute('onTap')?.(touchEvent);
		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityId') === 'settings-card-size-option-small')
			?.getAttribute('onTap')?.(touchEvent);

		expect(preferences.cardSize).toBe(CardSizes.small);
	});

	valdiIt('writes the selected on this day lookahead to preferences', async (driver) => {
		const preferences = mockPreferences();
		const viewModel = makeViewModel({
			preferences,
		});
		const component = driver.renderComponent(SettingsView, viewModel, undefined);

		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find(
				(v) => v.getAttribute('accessibilityLabel') === 'settings-on-this-day-lookahead-dropdown',
			)
			?.getAttribute('onTap')?.(touchEvent);
		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityId') === 'settings-on-this-day-lookahead-option-7')
			?.getAttribute('onTap')?.(touchEvent);

		expect(preferences.onThisDayLookaheadDays).toBe(7);
	});

	valdiIt('writes the selected upcoming limit to preferences', async (driver) => {
		const preferences = mockPreferences();
		const lidarr = makeLidarr();
		await lidarr.connect('http://lidarr.local:8686', 'key-1');
		const component = driver.renderComponent(
			SettingsView,
			makeViewModel({
				lidarr,
				preferences,
			}),
			undefined,
		);

		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'settings-upcoming-limit-dropdown')
			?.getAttribute('onTap')?.(touchEvent);
		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityId') === 'settings-upcoming-limit-option-3')
			?.getAttribute('onTap')?.(touchEvent);

		expect(preferences.upcomingLimit).toBe(3);
	});

	valdiIt('hides the upcoming limit while lidarr is not connected', async (driver) => {
		const component = driver.renderComponent(SettingsView, makeViewModel(), undefined);

		expect(
			elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View).find(
				(v) => v.getAttribute('accessibilityLabel') === 'settings-upcoming-limit-dropdown',
			),
		).toBeUndefined();
	});

	valdiIt('shows the upcoming limit once lidarr is connected', async (driver) => {
		const lidarr = makeLidarr();
		const component = driver.renderComponent(
			SettingsView,
			makeViewModel({
				lidarr,
			}),
			undefined,
		);

		await lidarr.connect('http://lidarr.local:8686', 'key-1');

		expect(
			elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View).find(
				(v) => v.getAttribute('accessibilityLabel') === 'settings-upcoming-limit-dropdown',
			),
		).toBeDefined();
	});

	valdiIt('toggling animations writes to preferences', async (driver) => {
		const preferences = mockPreferences();
		const viewModel = makeViewModel({
			preferences,
		});
		const component = driver.renderComponent(SettingsView, viewModel, undefined);

		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'settings-animations-toggle')
			?.getAttribute('onTap')?.(touchEvent);

		expect(preferences.animationsEnabled).toBe(false);
	});

	valdiIt('toggling readable logos writes to preferences', async (driver) => {
		const preferences = mockPreferences();
		const viewModel = makeViewModel({
			preferences,
		});
		const component = driver.renderComponent(SettingsView, viewModel, undefined);

		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'settings-readable-logos-toggle')
			?.getAttribute('onTap')?.(touchEvent);

		expect(preferences.readableLogosEnabled).toBe(false);
	});

	valdiIt('toggling seasonal easter eggs writes to preferences', async (driver) => {
		const preferences = mockPreferences();
		const viewModel = makeViewModel({
			preferences,
		});
		const component = driver.renderComponent(SettingsView, viewModel, undefined);

		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'settings-seasonal-easter-eggs-toggle')
			?.getAttribute('onTap')?.(touchEvent);

		expect(preferences.seasonalEasterEggsEnabled).toBe(false);
	});

	valdiIt('toggling download on wi-fi only writes to preferences', async (driver) => {
		const preferences = mockPreferences();
		const viewModel = makeViewModel({
			preferences,
		});
		const component = driver.renderComponent(SettingsView, viewModel, undefined);

		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'settings-download-on-wifi-toggle')
			?.getAttribute('onTap')?.(touchEvent);

		expect(preferences.downloadOnWifiOnly).toBe(true);
	});

	valdiIt('toggling include lyrics writes to preferences', async (driver) => {
		const preferences = mockPreferences();
		const viewModel = makeViewModel({
			preferences,
		});
		const component = driver.renderComponent(SettingsView, viewModel, undefined);

		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'settings-include-lyrics-toggle')
			?.getAttribute('onTap')?.(touchEvent);

		expect(preferences.includeLyricsInDownloads).toBe(true);
	});

	valdiIt('turning lidarr on asks for its address and api key', async (driver) => {
		const component = driver.renderComponent(SettingsViewWithSlot, makeViewModel(), undefined);

		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'settings-lidarr-toggle')
			?.getAttribute('onTap')?.(touchEvent);

		expect(
			elementTypeFind(componentGetElements(component), IRenderedElementViewClass.TextField).some(
				(field) => field.getAttribute('accessibilityId') === 'integration-api-key-input',
			),
		).toBe(true);
	});

	valdiIt('turning lidarr off disconnects it', async (driver) => {
		const lidarr = makeLidarr();
		await lidarr.connect('http://lidarr.local:8686', 'key-1');
		const component = driver.renderComponent(
			SettingsViewWithSlot,
			makeViewModel({
				lidarr,
			}),
			undefined,
		);

		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'settings-lidarr-toggle')
			?.getAttribute('onTap')?.(touchEvent);

		expect(lidarr.connected()).toBeNull();
	});

	valdiIt('turning playback reporting on asks to enable it', async (driver) => {
		const component = driver.renderComponent(SettingsViewWithSlot, makeViewModel(), undefined);

		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'settings-playback-reporting-toggle')
			?.getAttribute('onTap')?.(touchEvent);

		expect(
			elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View).some(
				(v) => v.getAttribute('accessibilityId') === 'integration-enable-modal',
			),
		).toBe(true);
	});

	valdiIt('turning playback reporting off disconnects it', async (driver) => {
		const playbackReporting = makePlaybackReporting();
		await playbackReporting.connect();
		const component = driver.renderComponent(
			SettingsViewWithSlot,
			makeViewModel({
				playbackReporting,
			}),
			undefined,
		);

		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'settings-playback-reporting-toggle')
			?.getAttribute('onTap')?.(touchEvent);

		expect(playbackReporting.connected()).toBe(false);
	});

	valdiIt('turning atolla stats on asks for its address and api key', async (driver) => {
		const component = driver.renderComponent(SettingsViewWithSlot, makeViewModel(), undefined);

		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'settings-atolla-stats-toggle')
			?.getAttribute('onTap')?.(touchEvent);

		expect(
			elementTypeFind(componentGetElements(component), IRenderedElementViewClass.TextField).some(
				(field) => field.getAttribute('accessibilityId') === 'integration-api-key-input',
			),
		).toBe(true);
	});

	valdiIt('turning atolla stats off disconnects it', async (driver) => {
		const atollaStats = makeAtollaStats();
		await atollaStats.connect('http://stats.local:9199', 'token-1');
		const component = driver.renderComponent(
			SettingsViewWithSlot,
			makeViewModel({
				atollaStats,
			}),
			undefined,
		);

		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'settings-atolla-stats-toggle')
			?.getAttribute('onTap')?.(touchEvent);

		expect(atollaStats.connected()).toBeNull();
	});

	valdiIt('turning audiomuse on asks for its address and token', async (driver) => {
		const component = driver.renderComponent(SettingsViewWithSlot, makeViewModel(), undefined);

		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'settings-audiomuse-toggle')
			?.getAttribute('onTap')?.(touchEvent);

		expect(
			elementTypeFind(componentGetElements(component), IRenderedElementViewClass.TextField).some(
				(field) => field.getAttribute('accessibilityId') === 'integration-api-key-input',
			),
		).toBe(true);
	});

	valdiIt('turning audiomuse off disconnects it', async (driver) => {
		const audioMuse = makeAudioMuse();
		await audioMuse.connect('http://audiomuse.local:8000', 'token-1');
		const component = driver.renderComponent(
			SettingsViewWithSlot,
			makeViewModel({
				audioMuse,
			}),
			undefined,
		);

		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'settings-audiomuse-toggle')
			?.getAttribute('onTap')?.(touchEvent);

		expect(audioMuse.connected()).toBeNull();
	});

	valdiIt('connecting lidarr online connects it', async (driver) => {
		const lidarr = makeLidarr();
		const component = driver.renderComponent(
			SettingsViewWithSlot,
			makeViewModel({
				lidarr,
			}),
			undefined,
		);

		await connectThroughModal(component, 'settings-lidarr-toggle');

		expect(lidarr.connected()).not.toBeNull();
	});

	valdiIt('connecting atolla stats while offline says so without contacting it', async (driver) => {
		const atollaStats = makeAtollaStats();
		const connect = spyOn(atollaStats, 'connect').and.callThrough();
		const component = driver.renderComponent(
			SettingsViewWithSlot,
			makeViewModel({
				atollaStats,
				connectionMode: ConnectionModes.offline,
			}),
			undefined,
		);

		await connectThroughModal(component, 'settings-atolla-stats-toggle');

		expect(labelValues(component)).toContain(Strings.errorsIntegrationOffline());
		expect(connect).not.toHaveBeenCalled();
	});

	valdiIt('connecting audiomuse while offline says so without contacting it', async (driver) => {
		const audioMuse = makeAudioMuse();
		const connect = spyOn(audioMuse, 'connect').and.callThrough();
		const component = driver.renderComponent(
			SettingsViewWithSlot,
			makeViewModel({
				audioMuse,
				connectionMode: ConnectionModes.offline,
			}),
			undefined,
		);

		await connectThroughModal(component, 'settings-audiomuse-toggle');

		expect(labelValues(component)).toContain(Strings.errorsIntegrationOffline());
		expect(connect).not.toHaveBeenCalled();
	});

	valdiIt('connecting lidarr while offline says so without contacting it', async (driver) => {
		const lidarr = makeLidarr();
		const connect = spyOn(lidarr, 'connect').and.callThrough();
		const component = driver.renderComponent(
			SettingsViewWithSlot,
			makeViewModel({
				connectionMode: ConnectionModes.offline,
				lidarr,
			}),
			undefined,
		);

		await connectThroughModal(component, 'settings-lidarr-toggle');

		expect(labelValues(component)).toContain(Strings.errorsIntegrationOffline());
		expect(connect).not.toHaveBeenCalled();
	});

	valdiIt(
		'enabling playback reporting while offline says so without contacting jellyfin',
		async (driver) => {
			const playbackReporting = makePlaybackReporting();
			const connect = spyOn(playbackReporting, 'connect').and.callThrough();
			const component = driver.renderComponent(
				SettingsViewWithSlot,
				makeViewModel({
					connectionMode: ConnectionModes.offline,
					playbackReporting,
				}),
				undefined,
			);

			tapLabelled(component, 'settings-playback-reporting-toggle');
			tapView(component, 'integration-enable-btn');
			await untilRenderComplete(component);

			expect(labelValues(component)).toContain(Strings.errorsIntegrationOffline());
			expect(connect).not.toHaveBeenCalled();
		},
	);

	valdiIt('logout confirm routes to the session controller', async (driver) => {
		const { calls, controller } = makeSessionController();
		const viewModel = makeViewModel({
			sessionController: controller,
		});
		const component = driver.renderComponent(SettingsViewWithSlot, viewModel, undefined);

		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'settings-logout-btn')
			?.getAttribute('onTap')?.(touchEvent);
		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'settings-logout-confirm-btn')
			?.getAttribute('onTap')?.(touchEvent);

		expect(calls.logout).toBe(1);
	});

	valdiIt('clear downloads confirm calls the download service', async (driver) => {
		let removed = 0;
		const downloadService = makeDownloadService({
			removeAllDownloads: () => {
				removed += 1;
			},
		});
		const viewModel = makeViewModel({
			downloadService,
		});
		const component = driver.renderComponent(SettingsViewWithSlot, viewModel, undefined);

		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'settings-downloads-delete-all-btn')
			?.getAttribute('onTap')?.(touchEvent);
		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'settings-downloads-clear-confirm-btn')
			?.getAttribute('onTap')?.(touchEvent);

		expect(removed).toBe(1);
	});

	valdiIt('cache clear confirm clears track caches and shows a toast', async (driver) => {
		let resetForTrackCacheCleared = 0;
		const playbackOrchestrator = makePlaybackOrchestrator({
			resetForTrackCacheCleared: () => {
				resetForTrackCacheCleared += 1;
			},
		});
		const toastService = new ToastService();
		const viewModel = makeViewModel({
			playbackOrchestrator,
			toastService,
		});
		const component = driver.renderComponent(SettingsViewWithSlot, viewModel, undefined);

		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'settings-cache-clear-btn')
			?.getAttribute('onTap')?.(touchEvent);
		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'cache-clear-confirm-btn')
			?.getAttribute('onTap')?.(touchEvent);

		expect(resetForTrackCacheCleared).toBe(1);
		expect(toastService.getCurrent()?.model.message).toBeTruthy();
	});

	valdiIt('cache clear confirm clears the lyrics cache', async (driver) => {
		let cleared = 0;
		const lyricsService = {
			cachedCount: () => Promise.resolve(0),
			clearAll: () => {
				cleared += 1;
				return Promise.resolve();
			},
		} as unknown as LyricsService;
		const viewModel = makeViewModel({
			lyricsService,
		});
		const component = driver.renderComponent(SettingsViewWithSlot, viewModel, undefined);

		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'settings-cache-clear-btn')
			?.getAttribute('onTap')?.(touchEvent);
		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'cache-clear-confirm-btn')
			?.getAttribute('onTap')?.(touchEvent);

		expect(cleared).toBe(1);
	});

	valdiIt('cache clear confirm forgets the checked artist logo colors', async (driver) => {
		let cleared = 0;
		const logoColorCheckService = {
			clearAll: () => {
				cleared += 1;
				return Promise.resolve();
			},
		} as unknown as LogoColorCheckService;
		const viewModel = makeViewModel({
			logoColorCheckService,
		});
		const component = driver.renderComponent(SettingsViewWithSlot, viewModel, undefined);

		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'settings-cache-clear-btn')
			?.getAttribute('onTap')?.(touchEvent);
		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'cache-clear-confirm-btn')
			?.getAttribute('onTap')?.(touchEvent);

		expect(cleared).toBe(1);
	});

	valdiIt('cache clear confirm clears the stored waveforms', async (driver) => {
		let cleared = 0;
		const playbackOrchestrator = makePlaybackOrchestrator({
			clearWaveformData: () => {
				cleared += 1;
			},
		});
		const viewModel = makeViewModel({
			playbackOrchestrator,
		});
		const component = driver.renderComponent(SettingsViewWithSlot, viewModel, undefined);

		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'settings-cache-clear-btn')
			?.getAttribute('onTap')?.(touchEvent);
		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'cache-clear-confirm-btn')
			?.getAttribute('onTap')?.(touchEvent);

		expect(cleared).toBe(1);
	});

	valdiIt('the clear-cache dialog shows the stored waveform count', async (driver) => {
		const playbackOrchestrator = makePlaybackOrchestrator({
			countWaveforms: () => Promise.resolve(3),
		});
		const viewModel = makeViewModel({
			playbackOrchestrator,
		});
		const component = driver.renderComponent(SettingsViewWithSlot, viewModel, undefined);
		await new Promise<void>((resolve) => setTimeout(resolve, 0));

		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'settings-cache-clear-btn')
			?.getAttribute('onTap')?.(touchEvent);

		const labels = elementTypeFind(
			componentGetElements(component),
			IRenderedElementViewClass.Label,
		).map((label) => label.getAttribute('value'));
		expect(labels).toContain('[ 3 ] waveforms');
	});

	valdiIt('sharing the debug log opens the native share sheet', async (driver) => {
		let shareCount = 0;
		Logger.register({
			clearLog: () => {},
			shareLog: () => {
				shareCount += 1;
			},
			writeLog: () => {},
		});
		const preferences = mockPreferences();
		void preferences.setDebugLoggingEnabled(true);
		const viewModel = makeViewModel({
			preferences,
		});
		const component = driver.renderComponent(SettingsView, viewModel, undefined);

		elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
			.find((v) => v.getAttribute('accessibilityLabel') === 'settings-debug-log-share-btn')
			?.getAttribute('onTap')?.(touchEvent);

		expect(shareCount).toBe(1);
	});

	valdiIt('shows the clock date in the dev date field as it changes', async (driver) => {
		const clock = new Clock(() => new Date(2026, 11, 23));
		const viewModel = makeViewModel({
			clock,
			devTools: {
				animationGalleryRenderer: () => () => {},
				toastGalleryRenderer: () => () => {},
			},
		});
		const component = driver.renderComponent(SettingsView, viewModel, undefined);
		const devDateValue = () =>
			elementTypeFind(componentGetElements(component), IRenderedElementViewClass.TextField)
				.find((field) => field.getAttribute('accessibilityLabel') === 'settings-dev-date-input')
				?.getAttribute('value');

		expect(devDateValue()).toBe('2026-12-23');

		clock.setDate(new Date(2026, 11, 25));
		await untilRenderComplete(component);

		expect(devDateValue()).toBe('2026-12-25');
	});
});

type RenderedComponent = Parameters<typeof untilRenderComplete>[0];

async function connectThroughModal(
	component: RenderedComponent,
	toggleLabel: string,
): Promise<void> {
	tapLabelled(component, toggleLabel);
	elementTypeFind(componentGetElements(component), IRenderedElementViewClass.TextField)
		.find((field) => field.getAttribute('accessibilityId') === 'integration-url-input')
		?.getAttribute('onChange')?.(editTextEvent('http://integration.local:8000'));
	elementTypeFind(componentGetElements(component), IRenderedElementViewClass.TextField)
		.find((field) => field.getAttribute('accessibilityId') === 'integration-api-key-input')
		?.getAttribute('onChange')?.(editTextEvent('key-1'));
	tapView(component, 'integration-authenticate-btn');
	await untilRenderComplete(component);
}

function labelValues(component: RenderedComponent): Array<unknown> {
	return elementTypeFind(componentGetElements(component), IRenderedElementViewClass.Label).map(
		(label) => label.getAttribute('value'),
	);
}

function tapLabelled(component: RenderedComponent, label: string): void {
	elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
		.find((v) => v.getAttribute('accessibilityLabel') === label)
		?.getAttribute('onTap')?.(touchEvent);
}

function tapView(component: RenderedComponent, id: string): void {
	elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
		.find((v) => v.getAttribute('accessibilityId') === id)
		?.getAttribute('onTap')?.(touchEvent);
}

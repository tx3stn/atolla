import 'jasmine/src/jasmine';
import { type AppServicesBag, appServices } from 'atolla_app/src/services/AppServices';
import type { PaletteListener } from 'atolla_app/src/services/ArtworkPaletteService';
import { appShellStore } from 'atolla_app/src/stores/AppShell';
import { BarColorStore } from 'atolla_app/src/stores/BarColor';
import { Clock } from 'atolla_app/src/stores/Clock';
import { NowPlayingSurface } from 'atolla_app/src/ui/components/NowPlayingSurface';
import { OverlayHost } from 'atolla_app/src/ui/views/OverlayHost';
import { attachRenderStats } from 'atolla_app/test/util/renderStats';
import { makeTestViewCache } from 'atolla_app/test/util/viewCache';
import type { PlaybackStore } from 'atolla_player/src/stores/Playback';
import { componentGetElements } from 'foundation/test/util/componentGetElements';
import { componentTypeFind } from 'foundation/test/util/componentTypeFind';
import { elementTypeFind } from 'foundation/test/util/elementTypeFind';
import { Component } from 'valdi_core/src/Component';
import { Device } from 'valdi_core/src/Device';
import { DetachedSlot } from 'valdi_core/src/slot/DetachedSlot';
import { IRenderedElementViewClass } from 'valdi_test/test/IRenderedElementViewClass';
import { InstrumentedComponentJSX } from 'valdi_test/test/JSXTestUtils';
import { makeTestLogoColorCheckService } from '../util/logoColorCheck';

const album = {
	artistId: 'artist-1',
	artistName: 'The Artist',
	id: 'album-1',
	imageUrl: 'https://example.com/art.jpg',
	name: 'The Album',
	releaseDate: '2024-01-01',
};

const track = {
	artistName: 'The Artist',
	duration: 240,
	id: 'track-1',
	name: 'The Track',
};

function playbackStore(overrides: Record<string, unknown> = {}): PlaybackStore {
	return {
		album: null,
		isPlaying: false,
		progressSeconds: 0,
		subscribe: () => () => {},
		track: null,
		trackArtists: [],
		trackIndex: 0,
		tracks: [],
		...overrides,
	} as unknown as PlaybackStore;
}

function subscribablePlaybackStore(overrides: Record<string, unknown> = {}): {
	notify: () => void;
	store: PlaybackStore;
} {
	// NowPlayingSurface subscribes too, so hold every listener rather than the last one
	const listeners = new Set<() => void>();
	const store = playbackStore({
		subscribe: (listener: () => void) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		...overrides,
	});
	const notify = (): void => {
		for (const listener of [
			...listeners,
		]) {
			listener();
		}
	};
	return {
		notify,
		store,
	};
}

interface SnowSettings {
	animationsEnabled: boolean;
	clock: Clock;
	seasonalEasterEggsEnabled: boolean;
}

function setServices(
	store: PlaybackStore,
	snowSettings: Partial<SnowSettings> = {},
): {
	notifyPalette: PaletteListener;
} {
	const stub = {} as unknown;
	let paletteListener: PaletteListener = () => {};
	appServices.set({
		barColors: new BarColorStore(),
		clock: snowSettings.clock ?? new Clock(),
		connectionMode: 'online',
		downloadingCount: 0,
		downloadService: stub as AppServicesBag['downloadService'],
		featureFlags: {
			multiRoom: false,
		},
		logoColorCheckService: makeTestLogoColorCheckService(),
		lyricsService: {
			get: () => undefined,
			load: () => Promise.resolve(null),
		} as unknown as AppServicesBag['lyricsService'],
		modalSlot: new DetachedSlot(),
		networkStatus: stub as AppServicesBag['networkStatus'],
		onRequestModeChange: async () => true,
		paletteQueue: stub as AppServicesBag['paletteQueue'],
		paletteService: {
			getPalette: () => undefined,
			subscribe: (listener: PaletteListener) => {
				paletteListener = listener;
				return () => {};
			},
		} as unknown as AppServicesBag['paletteService'],
		playbackOrchestrator: {
			getWaveformMaskUrl: () => undefined,
			subscribeOverlayContent: () => () => {},
		} as unknown as AppServicesBag['playbackOrchestrator'],
		playbackStore: store,
		playlistEditService: stub as AppServicesBag['playlistEditService'],
		preferences: {
			animationsEnabled: snowSettings.animationsEnabled ?? false,
			gridColumns: 3,
			language: 'en',
			seasonalEasterEggsEnabled: snowSettings.seasonalEasterEggsEnabled ?? true,
			subscribe: () => () => {},
		} as unknown as AppServicesBag['preferences'],
		sessionModalSlot: new DetachedSlot(),
		toastService: stub as AppServicesBag['toastService'],
		toastSlot: new DetachedSlot(),
		transport: stub as AppServicesBag['transport'],
		viewCache: makeTestViewCache(),
	});
	return {
		notifyPalette: (imageUrl?: string) => paletteListener(imageUrl),
	};
}

function labelValues(component: Parameters<typeof componentGetElements>[0]): Array<string> {
	const labels = elementTypeFind(componentGetElements(component), IRenderedElementViewClass.Label);
	return labels
		.map((label) => label.getAttribute('value'))
		.filter((value): value is string => typeof value === 'string');
}

// OverlayHost's Floating pass-through renders several siblings; a wrapping view gives the mounted root a
// single element, matching how AuthedApp hosts it in-tree.
class OverlayHostHarness extends Component {
	onRender(): void {
		<view>
			<OverlayHost />
		</view>;
	}
}

describe('OverlayHost', () => {
	let instrumented: ReturnType<typeof InstrumentedComponentJSX.create> | undefined;

	// Force Floating's bare pass-through slot so its children are traversable in the test tree; on iOS
	// Floating hosts them in a native AtollaFloatingView the test renderer cannot descend into.
	beforeEach(() => {
		spyOn(Device, 'isAndroid').and.returnValue(true);
	});

	// Destroy the mount so OverlayHost unsubscribes from appServices; otherwise a leaked subscriber
	// re-renders on another suite's appServices.set and crashes on its leaner stub bag.
	afterEach(() => {
		instrumented?.destroy();
		instrumented = undefined;
		appServices.clear();
		appShellStore.reset();
	});

	it('renders nothing until services are ready', () => {
		appServices.clear();
		instrumented = InstrumentedComponentJSX.create(OverlayHostHarness, {}, undefined);
		expect(labelValues(instrumented.getComponent())).not.toContain('The Track');
	});

	it('renders the now-playing track from the shared stores', () => {
		setServices(
			playbackStore({
				album,
				track,
				trackIndex: 0,
				tracks: [
					track,
				],
			}),
		);
		instrumented = InstrumentedComponentJSX.create(OverlayHostHarness, {}, undefined);
		expect(labelValues(instrumented.getComponent())).toContain('The Track');
	});

	it('omits the now-playing surface when nothing is playing', () => {
		setServices(playbackStore());
		instrumented = InstrumentedComponentJSX.create(OverlayHostHarness, {}, undefined);
		expect(labelValues(instrumented.getComponent())).not.toContain('The Track');
	});

	// the surface renders its queue list from the tracks OverlayHost drills in, so a reorder that
	// leaves track, index and length identical must still reach it
	describe('queue changes', () => {
		const second = {
			...track,
			id: 'track-2',
			name: 'Second Track',
		};
		const third = {
			...track,
			id: 'track-3',
			name: 'Third Track',
		};

		// the first notification always renders (the collapse signature starts empty), so seed it
		// before attaching stats and assert on what the second one does
		function mountWithSeededSignature(): {
			notify: () => void;
			stats: ReturnType<typeof attachRenderStats>;
			store: PlaybackStore;
		} {
			const { store, notify } = subscribablePlaybackStore({
				album,
				queueRevision: 0,
				track,
				trackIndex: 0,
				tracks: [
					track,
					second,
					third,
				],
			});
			setServices(store);
			instrumented = InstrumentedComponentJSX.create(OverlayHostHarness, {}, undefined);
			notify();
			return {
				notify,
				stats: attachRenderStats(instrumented.getComponent()),
				store,
			};
		}

		it('re-renders when the queue is reordered', () => {
			const { store, notify, stats } = mountWithSeededSignature();

			// a reorder of the upcoming tail leaves track, index and length identical
			store.tracks = [
				track,
				third,
				second,
			];
			store.queueRevision += 1;
			notify();

			expect(stats.visits('AppHeader')).toBeGreaterThan(0);
		});

		it('ignores a progress-only notification', () => {
			const { store, notify, stats } = mountWithSeededSignature();

			store.progressSeconds = 42;
			notify();

			expect(stats.visits('AppHeader')).toBe(0);
		});
	});

	// artwork palettes are pre-extracted for the whole library as covers are cached, but the overlay
	// only ever draws the playing track's. AppHeader is rendered unconditionally by overlayBars, so
	// zero visits means OverlayHost never re-rendered at all
	describe('palette notifications', () => {
		it('ignores a palette for artwork it is not displaying', () => {
			const services = setServices(
				playbackStore({
					album,
					track,
					trackIndex: 0,
					tracks: [
						track,
					],
				}),
			);
			instrumented = InstrumentedComponentJSX.create(OverlayHostHarness, {}, undefined);
			const stats = attachRenderStats(instrumented.getComponent());

			services.notifyPalette('https://example.com/some-other-album.jpg');

			expect(stats.visits('AppHeader')).toBe(0);
		});

		it('re-renders for the palette of the artwork it is displaying', () => {
			const services = setServices(
				playbackStore({
					album,
					track,
					trackIndex: 0,
					tracks: [
						track,
					],
				}),
			);
			instrumented = InstrumentedComponentJSX.create(OverlayHostHarness, {}, undefined);
			const stats = attachRenderStats(instrumented.getComponent());

			services.notifyPalette(album.imageUrl);

			expect(stats.visits('AppHeader')).toBeGreaterThan(0);
		});

		// warm-up and clear carry no url because they change many at once
		it('re-renders for a bulk palette change', () => {
			const services = setServices(
				playbackStore({
					album,
					track,
					trackIndex: 0,
					tracks: [
						track,
					],
				}),
			);
			instrumented = InstrumentedComponentJSX.create(OverlayHostHarness, {}, undefined);
			const stats = attachRenderStats(instrumented.getComponent());

			services.notifyPalette(undefined);

			expect(stats.visits('AppHeader')).toBeGreaterThan(0);
		});
	});

	describe('snow', () => {
		const christmasEve = new Date(2026, 11, 24);
		const dayBefore = new Date(2026, 11, 23);

		function playingStore(): PlaybackStore {
			return playbackStore({
				album,
				track,
				trackIndex: 0,
				tracks: [
					track,
				],
			});
		}

		function mount(snowSettings: SnowSettings): void {
			setServices(playingStore(), snowSettings);
			instrumented = InstrumentedComponentJSX.create(OverlayHostHarness, {}, undefined);
		}

		function playerShowsSnow(): boolean | undefined {
			return componentTypeFind(instrumented?.getComponent() ?? [], NowPlayingSurface)[0]?.viewModel
				.showSnow;
		}

		it('snows on a snow day with seasonal easter eggs and animations on', () => {
			mount({
				animationsEnabled: true,
				clock: new Clock(() => christmasEve),
				seasonalEasterEggsEnabled: true,
			});

			expect(playerShowsSnow()).toBe(true);
		});

		it('does not snow when animations are off', () => {
			mount({
				animationsEnabled: false,
				clock: new Clock(() => christmasEve),
				seasonalEasterEggsEnabled: true,
			});

			expect(playerShowsSnow()).toBe(false);
		});

		it('does not snow when seasonal easter eggs are off', () => {
			mount({
				animationsEnabled: true,
				clock: new Clock(() => christmasEve),
				seasonalEasterEggsEnabled: false,
			});

			expect(playerShowsSnow()).toBe(false);
		});

		it('does not snow outside the snow days', () => {
			mount({
				animationsEnabled: true,
				clock: new Clock(() => dayBefore),
				seasonalEasterEggsEnabled: true,
			});

			expect(playerShowsSnow()).toBe(false);
		});

		it('starts snowing when the clock is set to a snow day', () => {
			const clock = new Clock(() => dayBefore);
			mount({
				animationsEnabled: true,
				clock,
				seasonalEasterEggsEnabled: true,
			});

			clock.setDate(christmasEve);

			expect(playerShowsSnow()).toBe(true);
		});
	});
});

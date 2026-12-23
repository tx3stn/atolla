import 'jasmine/src/jasmine';
import { FooterTabs, HeaderTabs } from 'atolla_app/src/models/App';
import { type AppServicesBag, appServices } from 'atolla_app/src/services/AppServices';
import { backNavRouter } from 'atolla_app/src/services/BackNavRouter';
import { AppShellStore } from 'atolla_app/src/stores/AppShell';
import { Clock } from 'atolla_app/src/stores/Clock';
import { headerStore } from 'atolla_app/src/stores/Header';
import { makeTestViewCache } from 'atolla_app/test/util/viewCache';
import type { Album } from 'atolla_core/src/models/Album';
import { Device } from 'valdi_core/src/Device';
import type { NavigationController } from 'valdi_navigation/src/NavigationController';

function fakeController(): NavigationController {
	return {
		pop: jasmine.createSpy('pop'),
		popToSelf: jasmine.createSpy('popToSelf'),
		push: jasmine.createSpy('push'),
	} as unknown as NavigationController;
}

function setServices(overrides: Partial<AppServicesBag> = {}): void {
	const stub = {} as unknown;
	appServices.set({
		barColors: stub as AppServicesBag['barColors'],
		clock: new Clock(),
		connectionMode: 'online',
		downloadingCount: 0,
		downloadService: stub as AppServicesBag['downloadService'],
		featureFlags: {
			multiRoom: false,
		},
		logoColorCheckService: stub as AppServicesBag['logoColorCheckService'],
		lyricsService: stub as AppServicesBag['lyricsService'],
		modalSlot: stub as AppServicesBag['modalSlot'],
		networkStatus: stub as AppServicesBag['networkStatus'],
		onRequestModeChange: async () => true,
		paletteQueue: stub as AppServicesBag['paletteQueue'],
		paletteService: stub as AppServicesBag['paletteService'],
		playbackOrchestrator: stub as AppServicesBag['playbackOrchestrator'],
		playbackStore: {
			album: null,
			track: null,
		} as unknown as AppServicesBag['playbackStore'],
		playlistEditService: stub as AppServicesBag['playlistEditService'],
		preferences: stub as AppServicesBag['preferences'],
		sessionModalSlot: stub as AppServicesBag['sessionModalSlot'],
		toastService: stub as AppServicesBag['toastService'],
		toastSlot: stub as AppServicesBag['toastSlot'],
		transport: {
			getArtist: () => Promise.resolve(null),
		} as unknown as AppServicesBag['transport'],
		viewCache: makeTestViewCache(),
		...overrides,
	});
}

describe('AppShellStore', () => {
	let store: AppShellStore;

	beforeEach(() => {
		store = new AppShellStore();
		setServices();
	});

	afterEach(() => {
		appServices.clear();
	});

	it('starts on the home tab', () => {
		expect(store.activeFooterTab).toBe(FooterTabs.home);
	});

	it('switches the active tab, pops the previously active controller, and notifies', () => {
		const home = fakeController();
		store.registerController(FooterTabs.home, home);
		store.registerController(FooterTabs.search, fakeController());
		const listener = jasmine.createSpy('listener');
		store.subscribe(listener);

		store.handleFooterTabTap(FooterTabs.search);

		expect(store.activeFooterTab).toBe(FooterTabs.search);
		expect(home.popToSelf).toHaveBeenCalledWith(false);
		expect(listener).toHaveBeenCalled();
	});

	it('pops the outgoing tab detail stack on Android, where popToSelf is unavailable', () => {
		const home = fakeController();
		store.registerController(FooterTabs.home, home);
		const detailPage = fakeController();
		backNavRouter.setActiveTab(FooterTabs.home);
		backNavRouter.registerPage(detailPage);
		spyOn(Device, 'isAndroid').and.returnValue(true);

		store.handleFooterTabTap(FooterTabs.search);

		expect(detailPage.pop).toHaveBeenCalledWith(false);
		expect(home.popToSelf).not.toHaveBeenCalled();

		backNavRouter.unregisterPage(detailPage);
	});

	it('unwinds the tab back to its root when the already active tab is re-tapped', () => {
		const home = fakeController();
		store.registerController(FooterTabs.home, home);

		store.handleFooterTabTap(FooterTabs.home);

		expect(home.popToSelf).toHaveBeenCalledWith(false);
		expect(store.activeFooterTab).toBe(FooterTabs.home);
	});

	it('collapses the now-playing surface on every footer tab tap, including the active tab', () => {
		const before = store.nowPlayingCollapseSignal;
		store.handleFooterTabTap(FooterTabs.search);
		expect(store.nowPlayingCollapseSignal).toBeGreaterThan(before);

		const afterSwitch = store.nowPlayingCollapseSignal;
		const listener = jasmine.createSpy('listener');
		store.subscribe(listener);
		store.handleFooterTabTap(FooterTabs.search);

		expect(store.nowPlayingCollapseSignal).toBeGreaterThan(afterSwitch);
		expect(listener).toHaveBeenCalled();
	});

	it('setActiveTab updates backNavRouter and only notifies on a real change', () => {
		const setActiveTab = spyOn(backNavRouter, 'setActiveTab');
		const listener = jasmine.createSpy('listener');
		store.subscribe(listener);

		store.setActiveTab(FooterTabs.library);
		store.setActiveTab(FooterTabs.library);

		expect(setActiveTab).toHaveBeenCalledWith(FooterTabs.library);
		expect(store.activeFooterTab).toBe(FooterTabs.library);
		expect(listener).toHaveBeenCalledTimes(1);
	});

	it('pushes a detail onto the active tab controller', () => {
		const home = fakeController();
		store.registerController(FooterTabs.home, home);

		store.handleNowPlayingOpenPlaylist({
			id: 'p1',
		} as never);

		expect(home.push).toHaveBeenCalled();
	});

	it('falls back to the Library tab when the active tab has no controller', () => {
		const library = fakeController();
		store.registerController(FooterTabs.library, library);
		store.setActiveTab(FooterTabs.settings);

		store.handleNowPlayingOpenPlaylist({
			id: 'p1',
		} as never);

		expect(library.push).toHaveBeenCalled();
		expect(store.activeFooterTab).toBe(FooterTabs.library);
	});

	it('resolves the now-playing album and pushes it', () => {
		const home = fakeController();
		store.registerController(FooterTabs.home, home);
		setServices({
			playbackStore: {
				album: {
					id: 'a1',
				} as unknown as Album,
				track: null,
			} as unknown as AppServicesBag['playbackStore'],
		});

		store.handleNowPlayingAlbumTap();

		expect(home.push).toHaveBeenCalled();
	});

	it('does not push when there is no now-playing album to resolve', () => {
		const home = fakeController();
		store.registerController(FooterTabs.home, home);

		store.handleNowPlayingAlbumTap();

		expect(home.push).not.toHaveBeenCalled();
	});

	it('pushes the tapped now-playing artist', () => {
		const home = fakeController();
		store.registerController(FooterTabs.home, home);
		const artist = {
			id: 'artist-2',
			name: 'Artist Two',
		};

		store.handleNowPlayingArtistTap(artist);

		const pushed = (home.push as jasmine.Spy).calls.mostRecent().args[1] as {
			artist: unknown;
		};
		expect(pushed.artist).toEqual(artist);
	});

	it('does not push a now-playing artist with no id', () => {
		const home = fakeController();
		store.registerController(FooterTabs.home, home);

		store.handleNowPlayingArtistTap({
			id: '',
			name: 'Name Only',
		});

		expect(home.push).not.toHaveBeenCalled();
	});

	it('dismisses the detail and lands on the tapped Library section', () => {
		const home = fakeController();
		const library = fakeController();
		store.registerController(FooterTabs.home, home);
		store.registerController(FooterTabs.library, library);
		const onTabTap = jasmine.createSpy('onTabTap');
		headerStore.setDescriptor(FooterTabs.library, {
			activeTab: HeaderTabs.albums,
			kind: 'library',
			letterFilter: null,
			onAlphabetLetterTap: () => {},
			onTabTap,
		});

		store.handleDetailSectionTap(HeaderTabs.artists);

		expect(home.popToSelf).toHaveBeenCalledWith(false);
		expect(library.popToSelf).toHaveBeenCalledWith(false);
		expect(store.activeFooterTab).toBe(FooterTabs.library);
		expect(onTabTap).toHaveBeenCalledWith(HeaderTabs.artists);
	});

	it('reports nav readiness once home, library and search are registered', () => {
		expect(store.areNavTabsReady()).toBe(false);
		store.registerController(FooterTabs.home, fakeController());
		store.registerController(FooterTabs.library, fakeController());
		expect(store.areNavTabsReady()).toBe(false);
		store.registerController(FooterTabs.search, fakeController());
		expect(store.areNavTabsReady()).toBe(true);
	});

	it('reset clears controllers, returns to home, and notifies', () => {
		store.registerController(FooterTabs.home, fakeController());
		store.registerController(FooterTabs.library, fakeController());
		store.registerController(FooterTabs.search, fakeController());
		store.setActiveTab(FooterTabs.search);
		const listener = jasmine.createSpy('listener');
		store.subscribe(listener);

		store.reset();

		expect(store.activeFooterTab).toBe(FooterTabs.home);
		expect(store.areNavTabsReady()).toBe(false);
		expect(listener).toHaveBeenCalled();
	});
});

import { ConnectionModes } from 'atolla_app/src/models/App';
import { type AppServicesBag, appServices } from 'atolla_app/src/services/AppServices';
import { BarColorStore } from 'atolla_app/src/stores/BarColor';
import { Clock } from 'atolla_app/src/stores/Clock';
import { DetachedSlot } from 'valdi_core/src/slot/DetachedSlot';
import { makeTestViewCache } from './viewCache';

// populates the appServices singleton for specs that only care about a field or two of the bag.
// callers must appServices.clear() in afterEach, or a live subscriber in another suite re-renders
// against this bag
export function setTestAppServices(overrides: Partial<AppServicesBag> = {}): void {
	const stub = {} as unknown;
	appServices.set({
		barColors: new BarColorStore(),
		clock: new Clock(),
		connectionMode: ConnectionModes.online,
		downloadingCount: 0,
		downloadService: stub as AppServicesBag['downloadService'],
		featureFlags: {
			multiRoom: false,
		},
		logoColorCheckService: stub as AppServicesBag['logoColorCheckService'],
		lyricsService: stub as AppServicesBag['lyricsService'],
		modalSlot: new DetachedSlot(),
		networkStatus: stub as AppServicesBag['networkStatus'],
		onRequestModeChange: async () => true,
		paletteQueue: stub as AppServicesBag['paletteQueue'],
		paletteService: stub as AppServicesBag['paletteService'],
		playbackOrchestrator: stub as AppServicesBag['playbackOrchestrator'],
		playbackStore: stub as AppServicesBag['playbackStore'],
		playlistEditService: stub as AppServicesBag['playlistEditService'],
		preferences: stub as AppServicesBag['preferences'],
		sessionModalSlot: new DetachedSlot(),
		toastService: stub as AppServicesBag['toastService'],
		toastSlot: new DetachedSlot(),
		transport: stub as AppServicesBag['transport'],
		viewCache: makeTestViewCache(),
		...overrides,
	});
}

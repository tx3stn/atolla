import 'jasmine/src/jasmine';
import type { AudioMuseTransport } from 'atolla_app/src/integrations/audiomuse/Transport';
import { ConnectionModes } from 'atolla_app/src/models/App';
import Strings from 'atolla_app/src/Strings';
import { ToastService } from 'atolla_app/src/services/ToastService';
import { MixesSection } from 'atolla_app/src/ui/components/MixesSection';
import type { Track } from 'atolla_core/src/models/Track';
import type { Transport } from 'atolla_core/src/transports/Transport';
import type { PlaybackStore } from 'atolla_player/src/stores/Playback';
import { componentGetElements } from 'foundation/test/util/componentGetElements';
import { elementTypeFind } from 'foundation/test/util/elementTypeFind';
import { IRenderedElementViewClass } from 'valdi_test/test/IRenderedElementViewClass';
import { valdiIt } from 'valdi_test/test/JSXTestUtils';
import { touchEvent } from '../util/testEvents';

// accessibility ids are the stable contract shared with the e2e tests, so pin them here
const SHUFFLE_LIBRARY_TILE = 'card-mix-shuffle-library';
const RANDOM_ALBUM_TILE = 'card-mix-random-album';
const RANDOM_YEAR_TILE = 'card-mix-random-year';
const FOR_YOU_TILE = 'card-mix-for-you';

function mockTrack(id = 'track-1'): Track {
	return {
		duration: 180,
		id,
		name: `Track ${id}`,
	} as Track;
}

function mockTransport(overrides: Record<string, unknown> = {}): Transport {
	return {
		getRandomAlbum: () =>
			Promise.resolve({
				id: 'album-1',
				name: 'Album One',
			}),
		getRandomMusicYears: () =>
			Promise.resolve([
				1990,
			]),
		getShuffledLibraryTracks: () =>
			Promise.resolve({
				hasMore: false,
				items: [
					mockTrack(),
				],
			}),
		getTracksByAlbum: () =>
			Promise.resolve([
				mockTrack(),
			]),
		getTracksByYear: () =>
			Promise.resolve({
				hasMore: false,
				items: [
					mockTrack(),
				],
			}),
		...overrides,
	} as unknown as Transport;
}

interface MockPlaybackStore {
	playTracks: jasmine.Spy;
	setQueueFiller: jasmine.Spy;
	store: PlaybackStore;
	unsubscribe: jasmine.Spy;
}

function mockPlaybackStore(): MockPlaybackStore {
	const playTracks = jasmine.createSpy('playTracks');
	const setQueueFiller = jasmine.createSpy('setQueueFiller');
	const unsubscribe = jasmine.createSpy('unsubscribe');
	const store = {
		addToQueue: jasmine.createSpy('addToQueue'),
		play: jasmine.createSpy('play'),
		playTracks,
		setQueueFiller,
		subscribe: () => unsubscribe,
		trackIndex: 0,
		tracks: [] as Array<Track>,
	} as unknown as PlaybackStore;
	return {
		playTracks,
		setQueueFiller,
		store,
		unsubscribe,
	};
}

// drains the microtask queue so the fire-and-forget mix chains settle
async function flush(): Promise<void> {
	for (let i = 0; i < 10; i++) {
		await Promise.resolve();
	}
}

function tapTile(component: MixesSection, accessibilityLabel: string): void {
	const views = elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View);
	const tile = views.find((view) => view.getAttribute('accessibilityLabel') === accessibilityLabel);
	tile?.getAttribute('onTap')?.(touchEvent);
}

describe('MixesSection', () => {
	valdiIt('renders a tappable tile for each of the three mixes', async (driver) => {
		const viewModel = {
			connectionMode: ConnectionModes.online,
			gridColumns: 3,
			playbackStore: mockPlaybackStore().store,
			transport: mockTransport(),
		};
		const component = driver.renderComponent(MixesSection, viewModel, undefined);

		const views = elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View);
		const tiles = views.filter((view) =>
			view.getAttribute('accessibilityLabel')?.startsWith('card-mix-'),
		);

		expect(tiles.length).toBe(3);
		const labels = tiles.map((tile) => tile.getAttribute('accessibilityLabel'));
		expect(labels).toContain(SHUFFLE_LIBRARY_TILE);
		expect(labels).toContain(RANDOM_ALBUM_TILE);
		expect(labels).toContain(RANDOM_YEAR_TILE);
	});

	describe('shuffle library mix', () => {
		valdiIt('plays a page from the paginated endpoint when online', async (driver) => {
			const playback = mockPlaybackStore();
			const page = mockTrack('online-1');
			const viewModel = {
				connectionMode: ConnectionModes.online,
				gridColumns: 3,
				playbackStore: playback.store,
				transport: mockTransport({
					getShuffledLibraryTracks: () =>
						Promise.resolve({
							hasMore: false,
							items: [
								page,
							],
						}),
				}),
			};
			const component = driver.renderComponent(MixesSection, viewModel, undefined);

			tapTile(component, SHUFFLE_LIBRARY_TILE);
			await flush();

			expect(playback.playTracks).toHaveBeenCalledWith(
				[
					page,
				],
				0,
			);
		});

		valdiIt('plays the full shuffled library when offline', async (driver) => {
			const playback = mockPlaybackStore();
			const queue = [
				mockTrack('offline-1'),
				mockTrack('offline-2'),
			];
			const viewModel = {
				connectionMode: ConnectionModes.offline,
				gridColumns: 3,
				playbackStore: playback.store,
				transport: mockTransport({
					getShuffledLibraryTracks: () =>
						Promise.resolve({
							hasMore: false,
							items: queue,
						}),
				}),
			};
			const component = driver.renderComponent(MixesSection, viewModel, undefined);

			tapTile(component, SHUFFLE_LIBRARY_TILE);
			await flush();

			expect(playback.playTracks).toHaveBeenCalledWith(queue, 0);
		});

		valdiIt('does not play when the offline library is empty', async (driver) => {
			const playback = mockPlaybackStore();
			const viewModel = {
				connectionMode: ConnectionModes.offline,
				gridColumns: 3,
				playbackStore: playback.store,
				transport: mockTransport({
					getShuffledLibraryTracks: () =>
						Promise.resolve({
							hasMore: false,
							items: [],
						}),
				}),
			};
			const component = driver.renderComponent(MixesSection, viewModel, undefined);

			tapTile(component, SHUFFLE_LIBRARY_TILE);
			await flush();

			expect(playback.playTracks).not.toHaveBeenCalled();
		});

		valdiIt('swallows a rejected offline fetch and does not play', async (driver) => {
			const playback = mockPlaybackStore();
			const viewModel = {
				connectionMode: ConnectionModes.offline,
				gridColumns: 3,
				playbackStore: playback.store,
				transport: mockTransport({
					getShuffledLibraryTracks: () => Promise.reject(new Error('boom')),
				}),
			};
			const component = driver.renderComponent(MixesSection, viewModel, undefined);

			tapTile(component, SHUFFLE_LIBRARY_TILE);
			await flush();

			expect(playback.playTracks).not.toHaveBeenCalled();
		});

		valdiIt(
			'registers a background loader with the store when more pages remain',
			async (driver) => {
				const playback = mockPlaybackStore();
				const viewModel = {
					connectionMode: ConnectionModes.online,
					gridColumns: 3,
					playbackStore: playback.store,
					transport: mockTransport({
						getShuffledLibraryTracks: () =>
							Promise.resolve({
								hasMore: true,
								items: [
									mockTrack('p1'),
								],
							}),
					}),
				};
				const component = driver.renderComponent(MixesSection, viewModel, undefined);

				tapTile(component, SHUFFLE_LIBRARY_TILE);
				await flush();

				expect(playback.setQueueFiller.calls.mostRecent().args[0]).not.toBeNull();
			},
		);
	});

	describe('random album mix', () => {
		valdiIt('plays the tracks of the random album', async (driver) => {
			const playback = mockPlaybackStore();
			const tracks = [
				mockTrack('a1'),
				mockTrack('a2'),
			];
			const viewModel = {
				connectionMode: ConnectionModes.online,
				gridColumns: 3,
				playbackStore: playback.store,
				transport: mockTransport({
					getRandomAlbum: () =>
						Promise.resolve({
							id: 'album-9',
							name: 'Nine',
						}),
					getTracksByAlbum: () => Promise.resolve(tracks),
				}),
			};
			const component = driver.renderComponent(MixesSection, viewModel, undefined);

			tapTile(component, RANDOM_ALBUM_TILE);
			await flush();

			expect(playback.playTracks).toHaveBeenCalledWith(tracks, 0);
		});

		valdiIt('does not play when no random album is returned', async (driver) => {
			const playback = mockPlaybackStore();
			const viewModel = {
				connectionMode: ConnectionModes.online,
				gridColumns: 3,
				playbackStore: playback.store,
				transport: mockTransport({
					getRandomAlbum: () => Promise.resolve(null),
				}),
			};
			const component = driver.renderComponent(MixesSection, viewModel, undefined);

			tapTile(component, RANDOM_ALBUM_TILE);
			await flush();

			expect(playback.playTracks).not.toHaveBeenCalled();
		});

		valdiIt('swallows a rejected random album fetch', async (driver) => {
			const playback = mockPlaybackStore();
			const viewModel = {
				connectionMode: ConnectionModes.online,
				gridColumns: 3,
				playbackStore: playback.store,
				transport: mockTransport({
					getRandomAlbum: () => Promise.reject(new Error('boom')),
				}),
			};
			const component = driver.renderComponent(MixesSection, viewModel, undefined);

			tapTile(component, RANDOM_ALBUM_TILE);
			await flush();

			expect(playback.playTracks).not.toHaveBeenCalled();
		});
	});

	describe('random year mix', () => {
		valdiIt('falls through empty years to the next candidate', async (driver) => {
			const playback = mockPlaybackStore();
			const yearTrack = mockTrack('y-1991');
			const viewModel = {
				connectionMode: ConnectionModes.online,
				gridColumns: 3,
				playbackStore: playback.store,
				toastService: new ToastService(),
				transport: mockTransport({
					getRandomMusicYears: () =>
						Promise.resolve([
							1990,
							1991,
						]),
					getTracksByYear: (year: number) =>
						year === 1991
							? Promise.resolve({
									hasMore: false,
									items: [
										yearTrack,
									],
								})
							: Promise.resolve({
									hasMore: false,
									items: [],
								}),
				}),
			};
			const component = driver.renderComponent(MixesSection, viewModel, undefined);

			tapTile(component, RANDOM_YEAR_TILE);
			await flush();

			expect(playback.playTracks).toHaveBeenCalledTimes(1);
			expect(playback.playTracks).toHaveBeenCalledWith(
				[
					yearTrack,
				],
				0,
			);
		});
	});

	describe('for you mix', () => {
		function makeAudioMuse(
			forYouMix: (limit: number) => Promise<Array<string>>,
		): AudioMuseTransport {
			return {
				forYouMix,
				searchDescription: () => Promise.resolve([]),
				searchLyrics: () => Promise.resolve([]),
			};
		}

		function mixTileLabels(component: MixesSection): Array<string | undefined> {
			return elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
				.map((view) => view.getAttribute('accessibilityLabel'))
				.filter((label) => label?.startsWith('card-mix-'));
		}

		valdiIt('shows the for you tile last while audiomuse is connected', async (driver) => {
			const viewModel = {
				audioMuse: makeAudioMuse(() => Promise.resolve([])),
				connectionMode: ConnectionModes.online,
				gridColumns: 3,
				playbackStore: mockPlaybackStore().store,
				toastService: new ToastService(),
				transport: mockTransport(),
			};
			const component = driver.renderComponent(MixesSection, viewModel, undefined);

			expect(mixTileLabels(component)).toEqual([
				SHUFFLE_LIBRARY_TILE,
				RANDOM_ALBUM_TILE,
				RANDOM_YEAR_TILE,
				FOR_YOU_TILE,
			]);
		});

		valdiIt('has no for you tile while audiomuse is not connected', async (driver) => {
			const viewModel = {
				audioMuse: null,
				connectionMode: ConnectionModes.online,
				gridColumns: 3,
				playbackStore: mockPlaybackStore().store,
				toastService: new ToastService(),
				transport: mockTransport(),
			};
			const component = driver.renderComponent(MixesSection, viewModel, undefined);

			expect(mixTileLabels(component)).not.toContain(FOR_YOU_TILE);
		});

		valdiIt('plays up to 200 tracks in the order audiomuse gives them', async (driver) => {
			const playback = mockPlaybackStore();
			const limits: Array<number> = [];
			const viewModel = {
				audioMuse: makeAudioMuse((limit) => {
					limits.push(limit);
					return Promise.resolve([
						'seed-1',
						'near-1',
					]);
				}),
				connectionMode: ConnectionModes.online,
				gridColumns: 3,
				playbackStore: playback.store,
				toastService: new ToastService(),
				transport: mockTransport({
					getTracksByIds: (ids: Array<string>) =>
						Promise.resolve(
							[
								...ids,
							]
								.reverse()
								.map((id) => mockTrack(id)),
						),
				}),
			};
			const component = driver.renderComponent(MixesSection, viewModel, undefined);

			tapTile(component, FOR_YOU_TILE);
			await flush();

			expect(limits).toEqual([
				200,
			]);
			expect(playback.playTracks).toHaveBeenCalledWith(
				[
					mockTrack('seed-1'),
					mockTrack('near-1'),
				],
				0,
			);
		});

		valdiIt(
			'shows the mix failed toast without a track lookup when audiomuse has no mix',
			async (driver) => {
				const playback = mockPlaybackStore();
				const toastService = new ToastService();
				const getTracksByIds = jasmine.createSpy('getTracksByIds');
				const viewModel = {
					audioMuse: makeAudioMuse(() => Promise.resolve([])),
					connectionMode: ConnectionModes.online,
					gridColumns: 3,
					playbackStore: playback.store,
					toastService,
					transport: mockTransport({
						getTracksByIds,
					}),
				};
				const component = driver.renderComponent(MixesSection, viewModel, undefined);

				tapTile(component, FOR_YOU_TILE);
				await flush();

				expect(toastService.getCurrent()?.model.message).toBe(Strings.mixFailedToast());
				expect(getTracksByIds).not.toHaveBeenCalled();
				expect(playback.playTracks).not.toHaveBeenCalled();
			},
		);

		valdiIt('shows the mix failed toast when audiomuse cannot build the mix', async (driver) => {
			const playback = mockPlaybackStore();
			const toastService = new ToastService();
			const viewModel = {
				audioMuse: makeAudioMuse(() => Promise.reject(new Error('request failed'))),
				connectionMode: ConnectionModes.online,
				gridColumns: 3,
				playbackStore: playback.store,
				toastService,
				transport: mockTransport(),
			};
			const component = driver.renderComponent(MixesSection, viewModel, undefined);

			tapTile(component, FOR_YOU_TILE);
			await flush();

			expect(toastService.getCurrent()?.model.message).toBe(Strings.mixFailedToast());
			expect(playback.playTracks).not.toHaveBeenCalled();
		});
	});

	describe('starting a mix', () => {
		valdiIt('clears any active loader on the store even when nothing plays', async (driver) => {
			const playback = mockPlaybackStore();
			const viewModel = {
				connectionMode: ConnectionModes.offline,
				gridColumns: 3,
				playbackStore: playback.store,
				transport: mockTransport({
					getShuffledLibraryTracks: () =>
						Promise.resolve({
							hasMore: false,
							items: [],
						}),
				}),
			};
			const component = driver.renderComponent(MixesSection, viewModel, undefined);

			tapTile(component, SHUFFLE_LIBRARY_TILE);
			await flush();

			expect(playback.setQueueFiller).toHaveBeenCalledWith(null);
			expect(playback.playTracks).not.toHaveBeenCalled();
		});
	});
});

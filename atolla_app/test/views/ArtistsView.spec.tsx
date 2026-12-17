import 'jasmine/src/jasmine';
import type { LyricsService } from 'atolla_app/src/services/LyricsService';
import { Preferences } from 'atolla_app/src/stores/Preferences';
import { ArtistsView } from 'atolla_app/src/ui/views/ArtistsView';
import { ArtistView } from 'atolla_app/src/ui/views/ArtistView';
import { makeTestViewCache } from 'atolla_app/test/util/viewCache';
import { PlaybackStore } from 'atolla_player/src/stores/Playback';
import { componentGetElements } from 'foundation/test/util/componentGetElements';
import { elementTypeFind } from 'foundation/test/util/elementTypeFind';
import { IRenderedElementViewClass } from 'valdi_test/test/IRenderedElementViewClass';
import { InstrumentedComponentJSX, valdiIt } from 'valdi_test/test/JSXTestUtils';
import { touchEvent } from '../util/testEvents';

const pageSize = 24;

function makeNavigationController() {
	let pushedComponent: unknown = null;
	let pushedViewModel: Record<
		string,
		{
			id?: string;
		}
	> | null = null;
	const navigationController = {
		getPushed: () => ({
			component: pushedComponent,
			viewModel: pushedViewModel,
		}),
		push: (component: unknown, viewModel: unknown) => {
			pushedComponent = component;
			pushedViewModel = viewModel as Record<
				string,
				{
					id?: string;
				}
			>;
		},
	};
	return navigationController;
}

function makeArtists(count: number) {
	return Array.from(
		{
			length: count,
		},
		(_, index) => ({
			id: `artist-${index}`,
			imageUrl: `https://example.com/artist-${index}.jpg`,
			name: `Artist ${String(index).padStart(3, '0')}`,
		}),
	);
}

async function flushAsyncWork() {
	await Promise.resolve();
	await Promise.resolve();
}

function makePreferences(): Preferences {
	return new Preferences({
		fetchString: async () => '',
		storeString: async () => {},
	});
}

describe('ArtistsView', () => {
	valdiIt('renders artist names from state', async (driver) => {
		const artists = [
			{
				id: 'artist-1',
				name: 'Artist One',
			},
			{
				id: 'artist-2',
				name: 'Artist Two',
			},
		];
		const transport = {
			getArtists: async () => ({
				hasMore: false,
				items: artists,
			}),
		};

		const viewModel = {
			active: true,
			lyricsService: {} as LyricsService,
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			preload: false,
			transport,
			viewCache: makeTestViewCache(),
		};
		const component = driver.renderComponent(ArtistsView, viewModel, undefined);
		component.setState({
			artists,
		});

		expect(component.state.artists.length).toBe(2);
		const labels = elementTypeFind(
			componentGetElements(component),
			IRenderedElementViewClass.Label,
		);
		const values = labels.map((label) => label.getAttribute('value'));
		expect(values).toContain('Artist One');
		expect(values).toContain('Artist Two');
	});

	valdiIt('pushes ArtistView when card is tapped', async (driver) => {
		const artists = [
			{
				id: 'artist-1',
				name: 'Artist One',
			},
		];
		const transport = {
			getArtists: async () => ({
				hasMore: false,
				items: artists,
			}),
		};

		const navigationController = makeNavigationController();
		const viewModel = {
			active: true,
			navigationController,
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			preload: false,
			transport,
			viewCache: makeTestViewCache(),
		};
		const component = driver.renderComponent(ArtistsView, viewModel, undefined);
		component.setState({
			artists,
		});

		const views = elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View);
		const firstCard = views.find(
			(view) => view.getAttribute('accessibilityLabel') === 'card-artist-1',
		);
		firstCard?.getAttribute('onTap')?.(touchEvent);

		const { component: pushedComponent, viewModel: pushedViewModel } =
			navigationController.getPushed();
		expect(pushedComponent).toBe(ArtistView);
		expect(pushedViewModel?.artist?.id).toBe('artist-1');
	});

	valdiIt('opens context menu when card is long pressed', async (driver) => {
		const artists = [
			{
				id: 'artist-1',
				logoUrl: 'https://example.com/logo.jpg',
				name: 'Artist One',
			},
		];
		const transport = {
			getArtists: async () => ({
				hasMore: false,
				items: artists,
			}),
		};

		const viewModel = {
			active: true,
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			preload: false,
			transport,
			viewCache: makeTestViewCache(),
		};
		const component = driver.renderComponent(ArtistsView, viewModel, undefined);
		component.setState({
			artists,
		});

		component.handleArtistCardLongPress({
			id: 'artist-1',
			kind: 'artist',
		});

		expect(component.state.contextMenuCard).toEqual({
			artist: artists[0],
			kind: 'artist',
		});
	});

	valdiIt('buckets the letter filter on the sort key, not the display name', async (driver) => {
		const artists = [
			{
				id: 'artist-1',
				name: 'The Cure',
				sortName: 'cure',
			},
			{
				id: 'artist-2',
				name: 'A Perfect Circle',
				sortName: 'perfect circle',
			},
			{
				id: 'artist-3',
				name: 'Chromatics',
				sortName: 'chromatics',
			},
		];
		const transport = {
			getArtists: async () => ({
				hasMore: false,
				items: artists,
			}),
		};

		const viewModel = {
			active: true,
			letterFilter: 'C',
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			preload: false,
			transport,
			viewCache: makeTestViewCache(),
		};
		const component = driver.renderComponent(ArtistsView, viewModel, undefined);
		component.setState({
			artists,
		});

		const values = elementTypeFind(
			componentGetElements(component),
			IRenderedElementViewClass.Label,
		).map((label) => label.getAttribute('value'));

		expect(values).toContain('Chromatics');
		expect(values).toContain('The Cure');
		expect(values).not.toContain('A Perfect Circle');
	});

	valdiIt('requests a server-side prefix filter when a letter filter is active', async (driver) => {
		const requestedStartsWith: Array<string | undefined> = [];
		const transport = {
			getArtists: (
				_page: number,
				_size: number,
				options?: {
					startsWith?: string;
				},
			) => {
				requestedStartsWith.push(options?.startsWith);
				return Promise.resolve({
					hasMore: false,
					items: makeArtists(3),
				});
			},
		};

		const viewModel = {
			active: true,
			letterFilter: 'a',
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			preload: false,
			transport,
			viewCache: makeTestViewCache(),
		};
		driver.renderComponent(ArtistsView, viewModel, undefined);

		await flushAsyncWork();
		await flushAsyncWork();

		expect(requestedStartsWith).toContain('a');
	});

	valdiIt('loads next artist page when prefetch trigger scrolls into view', async (driver) => {
		const allArtists = makeArtists(60);
		const transport = {
			getArtists: (page: number, size: number) => {
				const start = (page - 1) * size;
				const end = start + size;
				return Promise.resolve({
					hasMore: end < allArtists.length,
					items: allArtists.slice(start, end),
				});
			},
		};

		const viewModel = {
			active: true,
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			preload: false,
			transport,
			viewCache: makeTestViewCache(),
		};
		const component = driver.renderComponent(ArtistsView, viewModel, undefined);

		await flushAsyncWork();
		await flushAsyncWork();
		expect(component.state.artists.length).toBe(pageSize);

		const views = elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View);
		const prefetchTrigger = views.find(
			(view) => view.getAttribute('accessibilityLabel') === 'grid-prefetch-trigger',
		);
		prefetchTrigger?.getAttribute('onVisibilityChanged')?.(true, 0);
		await flushAsyncWork();

		expect(component.state.artists.length).toBe(pageSize * 2);
	});

	valdiIt(
		'shows the nothing-downloaded empty state when offline with no artists',
		async (driver) => {
			const transport = {
				getArtists: async () => ({
					hasMore: false,
					items: [],
				}),
			};

			const viewModel = {
				active: true,
				isOfflineMode: true,
				navigationController: makeNavigationController(),
				playbackStore: new PlaybackStore(),
				preferences: makePreferences(),
				preload: false,
				transport,
				viewCache: makeTestViewCache(),
			};
			const component = driver.renderComponent(ArtistsView, viewModel, undefined);

			await flushAsyncWork();
			await flushAsyncWork();

			const views = elementTypeFind(
				componentGetElements(component),
				IRenderedElementViewClass.View,
			);
			const emptyState = views.find(
				(view) => view.getAttribute('accessibilityLabel') === 'library-empty-state',
			);
			expect(emptyState).toBeDefined();

			const retry = views.find(
				(view) => view.getAttribute('accessibilityLabel') === 'grid-load-more-retry',
			);
			expect(retry).toBeUndefined();
		},
	);

	valdiIt('hides the empty state when offline artists are present', async (driver) => {
		const transport = {
			getArtists: async () => ({
				hasMore: false,
				items: [
					{
						id: 'artist-1',
						name: 'Artist One',
					},
				],
			}),
		};

		const viewModel = {
			active: true,
			isOfflineMode: true,
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			preload: false,
			transport,
			viewCache: makeTestViewCache(),
		};
		const component = driver.renderComponent(ArtistsView, viewModel, undefined);

		await flushAsyncWork();
		await flushAsyncWork();

		const views = elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View);
		const emptyState = views.find(
			(view) => view.getAttribute('accessibilityLabel') === 'library-empty-state',
		);
		expect(emptyState).toBeUndefined();
	});

	describe('deferred loading', () => {
		function renderHiddenArtists() {
			const requests = {
				artists: 0,
			};
			const transport = {
				getArtists: async () => {
					requests.artists += 1;
					return {
						hasMore: false,
						items: [],
					};
				},
			};
			const viewModel = {
				active: false,
				navigationController: makeNavigationController(),
				playbackStore: new PlaybackStore(),
				preferences: makePreferences(),
				preload: false,
				transport,
				viewCache: makeTestViewCache(),
			};
			const instrumented = InstrumentedComponentJSX.create(ArtistsView, viewModel, undefined);
			return {
				instrumented,
				requests,
				viewModel,
			};
		}

		it('loads nothing while inactive and not preloading', async () => {
			const { requests } = renderHiddenArtists();

			await flushAsyncWork();

			expect(requests.artists).toBe(0);
		});

		it('loads once it becomes active', async () => {
			const { instrumented, requests, viewModel } = renderHiddenArtists();
			await flushAsyncWork();

			instrumented.setViewModel({
				...viewModel,
				active: true,
			});
			await flushAsyncWork();

			expect(requests.artists).toBe(1);
		});

		it('loads in the background once preload is allowed', async () => {
			const { instrumented, requests, viewModel } = renderHiddenArtists();
			await flushAsyncWork();

			instrumented.setViewModel({
				...viewModel,
				preload: true,
			});
			await flushAsyncWork();

			expect(requests.artists).toBe(1);
		});

		it('does not load again when it becomes active after preloading', async () => {
			const { instrumented, requests, viewModel } = renderHiddenArtists();
			instrumented.setViewModel({
				...viewModel,
				preload: true,
			});
			await flushAsyncWork();

			instrumented.setViewModel({
				...viewModel,
				active: true,
				preload: true,
			});
			await flushAsyncWork();

			expect(requests.artists).toBe(1);
		});
	});
});

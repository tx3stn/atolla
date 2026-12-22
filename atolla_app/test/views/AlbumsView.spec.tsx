import 'jasmine/src/jasmine';
import { ConnectionModes } from 'atolla_app/src/models/App';
import type { LyricsService } from 'atolla_app/src/services/LyricsService';
import { Preferences } from 'atolla_app/src/stores/Preferences';
import { AlbumsView, type AlbumsViewModel } from 'atolla_app/src/ui/views/AlbumsView';
import { AlbumView } from 'atolla_app/src/ui/views/AlbumView';
import { makeTestViewCache } from 'atolla_app/test/util/viewCache';
import { PlaybackStore } from 'atolla_player/src/stores/Playback';
import { componentGetElements } from 'foundation/test/util/componentGetElements';
import { elementTypeFind } from 'foundation/test/util/elementTypeFind';
import { Component } from 'valdi_core/src/Component';
import { DetachedSlot } from 'valdi_core/src/slot/DetachedSlot';
import { DetachedSlotRenderer } from 'valdi_core/src/slot/DetachedSlotRenderer';
import { IRenderedElementViewClass } from 'valdi_test/test/IRenderedElementViewClass';
import { InstrumentedComponentJSX, valdiIt } from 'valdi_test/test/JSXTestUtils';
import { makeTestLogoColorCheckService } from '../util/logoColorCheck';
import { touchEvent, touchEventWith } from '../util/testEvents';

class AlbumsViewWithSlot extends Component<AlbumsViewModel> {
	private slot = new DetachedSlot();

	onRender() {
		<view>
			<AlbumsView {...this.viewModel} modalSlot={this.slot} />
			<DetachedSlotRenderer detachedSlot={this.slot} />
		</view>;
	}
}

function findByLabel(component: unknown, label: string) {
	return elementTypeFind(
		componentGetElements(component as never),
		IRenderedElementViewClass.View,
	).find((view) => view.getAttribute('accessibilityLabel') === label);
}

// renders run synchronously and resume awaiting test bodies mid-render, so a fixed flush count
// can observe a half-built tree; poll for the element instead
async function waitForLabel(component: unknown, label: string): Promise<void> {
	for (let i = 0; i < 50 && !findByLabel(component, label); i += 1) {
		await Promise.resolve();
	}
}

function longPressCard(component: unknown, label: string): void {
	jasmine.clock().install();
	try {
		findByLabel(component, label)?.getAttribute('onTouch')?.(
			touchEventWith({
				state: 0,
			}),
		);
		jasmine.clock().tick(500);
	} finally {
		jasmine.clock().uninstall();
	}
}

const pageSize = 24;

function makeAlbums(count: number) {
	return Array.from(
		{
			length: count,
		},
		(_, index) => ({
			artistId: `artist-${index}`,
			artistName: `Artist ${index}`,
			id: `album-${index}`,
			imageUrl: `https://example.com/album-${index}.jpg`,
			name: `Album ${String(index).padStart(3, '0')}`,
		}),
	);
}

async function flushAsyncWork() {
	await Promise.resolve();
	await Promise.resolve();
}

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

function makePreferences(): Preferences {
	return new Preferences({
		fetchString: async () => '',
		storeString: async () => {},
	});
}

// the grid pages in when its prefetch trigger scrolls into view, so drive that signal rather
// than a layout pass: a layout edge only arrives incidentally and paging must not depend on it
function scrollPrefetchTriggerIntoView(
	component: Parameters<typeof componentGetElements>[0],
): void {
	const trigger = elementTypeFind(
		componentGetElements(component),
		IRenderedElementViewClass.View,
	).find((view) => view.getAttribute('accessibilityLabel') === 'grid-prefetch-trigger');
	trigger?.getAttribute('onVisibilityChanged')?.(true, 0);
}

describe('AlbumsView', () => {
	valdiIt('loads first page only on create', async (driver) => {
		const allAlbums = makeAlbums(70);
		const transport = {
			getAlbums: (page: number, size: number) => {
				const start = (page - 1) * size;
				const end = start + size;
				return Promise.resolve({
					hasMore: end < allAlbums.length,
					items: allAlbums.slice(start, end),
				});
			},
		};

		const viewModel = {
			lyricsService: {} as LyricsService,
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			transport,
			viewCache: makeTestViewCache(),
		};
		const component = driver.renderComponent(AlbumsView, viewModel, undefined);

		await flushAsyncWork();
		await flushAsyncWork();

		expect(component.state.albums.length).toBe(pageSize);
	});

	valdiIt('paints albums from the view cache before the network resolves', async (driver) => {
		const cached = makeAlbums(5);
		const viewCache = makeTestViewCache();
		viewCache.store('list:albums:all', cached);

		type Page = {
			hasMore: boolean;
			items: ReturnType<typeof makeAlbums>;
		};
		let resolveNetwork: ((value: Page) => void) | undefined;
		const transport = {
			getAlbums: () =>
				new Promise<Page>((resolve) => {
					resolveNetwork = resolve;
				}),
		};

		const viewModel = {
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			transport,
			viewCache,
		};
		const component = driver.renderComponent(AlbumsView, viewModel, undefined);

		// the cached page paints synchronously on create, before the network settles
		expect(component.state.albums.length).toBe(5);

		resolveNetwork?.({
			hasMore: false,
			items: makeAlbums(24),
		});
		await flushAsyncWork();

		// the fresh network result replaces the cached paint
		expect(component.state.albums.length).toBe(24);
	});

	valdiIt('loads next page when prefetch trigger scrolls into view', async (driver) => {
		const allAlbums = makeAlbums(80);
		const transport = {
			getAlbums: (page: number, size: number) => {
				const start = (page - 1) * size;
				const end = start + size;
				return Promise.resolve({
					hasMore: end < allAlbums.length,
					items: allAlbums.slice(start, end),
				});
			},
		};

		const viewModel = {
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			transport,
			viewCache: makeTestViewCache(),
		};
		const component = driver.renderComponent(AlbumsView, viewModel, undefined);

		await flushAsyncWork();
		await flushAsyncWork();
		expect(component.state.albums.length).toBe(pageSize);

		scrollPrefetchTriggerIntoView(component);
		await flushAsyncWork();

		expect(component.state.albums.length).toBe(pageSize * 2);

		scrollPrefetchTriggerIntoView(component);
		await flushAsyncWork();

		expect(component.state.albums.length).toBe(pageSize * 3);

		scrollPrefetchTriggerIntoView(component);
		await flushAsyncWork();

		expect(component.state.albums.length).toBe(80);
	});

	// AlbumsView.onViewModelUpdate calls setState, so re-rendering through the shared driver
	// re-enters ('Already rendering'); root-mount via InstrumentedComponentJSX so setViewModel
	// re-renders on its own renderer, matching the production offline->online toggle.
	valdiIt('resumes pagination after toggling from offline to online', async () => {
		const allAlbums = makeAlbums(80);
		const viewCache = makeTestViewCache();
		// the online page-1 the app cached before going offline; paints on the toggle back
		viewCache.store('list:albums:all', allAlbums.slice(0, pageSize));

		type Page = {
			hasMore: boolean;
			items: ReturnType<typeof makeAlbums>;
		};
		let resolvePageOne: ((value: Page) => void) | undefined;
		const transport = {
			getAlbums: (page: number, size: number) => {
				if (page === 1) {
					return new Promise<Page>((resolve) => {
						resolvePageOne = resolve;
					});
				}
				const start = (page - 1) * size;
				const end = start + size;
				return Promise.resolve({
					hasMore: end < allAlbums.length,
					items: allAlbums.slice(start, end),
				});
			},
		};

		const viewModel = (isOfflineMode: boolean) => ({
			isOfflineMode,
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			transport,
			viewCache,
		});

		const instrumented = InstrumentedComponentJSX.create(AlbumsView, viewModel(true), undefined);
		const component = instrumented.getComponent();
		await flushAsyncWork();

		// toggle online: reset + seed the cached page-1 (pageSize) while page 1 refetches
		instrumented.setViewModel(viewModel(false));
		expect(component.state.albums.length).toBe(pageSize);

		// the prefetch trigger fires while page 1 is still in flight, so the controller drops it
		scrollPrefetchTriggerIntoView(component);
		await flushAsyncWork();

		// page 1 resolves at the same count the seed painted
		resolvePageOne?.({
			hasMore: true,
			items: allAlbums.slice(0, pageSize),
		});
		await flushAsyncWork();
		expect(component.state.albums.length).toBe(pageSize);

		// scrolling must now page again rather than staying stuck on the first page
		scrollPrefetchTriggerIntoView(component);
		await flushAsyncWork();
		expect(component.state.albums.length).toBe(pageSize * 2);
	});

	valdiIt('drops downloaded albums once offline data is invalidated', async () => {
		let downloadedAlbums = makeAlbums(3);
		const transport = {
			getAlbums: () =>
				Promise.resolve({
					hasMore: false,
					items: downloadedAlbums,
				}),
		};

		const viewCache = makeTestViewCache(ConnectionModes.offline);
		const viewModel = (offlineDataInvalidations: number) => ({
			isOfflineMode: true,
			navigationController: makeNavigationController(),
			offlineDataInvalidations,
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			transport,
			viewCache,
		});

		const instrumented = InstrumentedComponentJSX.create(AlbumsView, viewModel(0), undefined);
		const component = instrumented.getComponent();
		await flushAsyncWork();
		expect(component.state.albums.length).toBe(3);

		// clearing downloads empties what the offline transport can serve
		downloadedAlbums = [];
		instrumented.setViewModel(viewModel(1));
		await flushAsyncWork();

		expect(component.state.albums.length).toBe(0);
	});

	valdiIt('keeps its albums when downloads are removed while online', async () => {
		const albums = makeAlbums(3);
		let requestCount = 0;
		const transport = {
			getAlbums: () => {
				requestCount += 1;
				return Promise.resolve({
					hasMore: false,
					items: albums,
				});
			},
		};
		const viewCache = makeTestViewCache();

		const viewModel = (offlineDataInvalidations: number) => ({
			isOfflineMode: false,
			navigationController: makeNavigationController(),
			offlineDataInvalidations,
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			transport,
			viewCache,
		});

		const instrumented = InstrumentedComponentJSX.create(AlbumsView, viewModel(0), undefined);
		const component = instrumented.getComponent();
		await flushAsyncWork();
		expect(requestCount).toBe(1);

		instrumented.setViewModel(viewModel(1));
		await flushAsyncWork();

		expect(component.state.albums.length).toBe(3);
		expect(requestCount).toBe(1);
	});

	valdiIt('shows retry state when next page fails and recovers on retry', async (driver) => {
		const allAlbums = makeAlbums(90);
		let shouldFailThirdPage = true;
		const transport = {
			getAlbums: (page: number, size: number) => {
				if (page === 3 && shouldFailThirdPage) {
					return Promise.reject(new Error('load more failed'));
				}
				const start = (page - 1) * size;
				const end = start + size;
				return Promise.resolve({
					hasMore: end < allAlbums.length,
					items: allAlbums.slice(start, end),
				});
			},
		};

		const viewModel = {
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			transport,
			viewCache: makeTestViewCache(),
		};
		const component = driver.renderComponent(AlbumsView, viewModel, undefined);

		await flushAsyncWork();
		await flushAsyncWork();
		expect(component.state.albums.length).toBe(pageSize);

		scrollPrefetchTriggerIntoView(component);
		await flushAsyncWork();

		expect(component.state.albums.length).toBe(pageSize * 2);

		scrollPrefetchTriggerIntoView(component);
		await flushAsyncWork();

		expect(component.state.nextPageFailed).toBeTrue();
		expect(component.state.albums.length).toBe(pageSize * 2);

		shouldFailThirdPage = false;
		component.retryLoadMore();
		await flushAsyncWork();

		expect(component.state.nextPageFailed).toBeFalse();
		expect(component.state.albums.length).toBe(pageSize * 3);

		scrollPrefetchTriggerIntoView(component);
		await flushAsyncWork();
		expect(component.state.albums.length).toBe(90);
	});

	valdiIt('requests a server-side prefix filter when a letter filter is active', async (driver) => {
		const requestedStartsWith: Array<string | undefined> = [];
		const transport = {
			getAlbums: (
				_page: number,
				_size: number,
				options?: {
					startsWith?: string;
				},
			) => {
				requestedStartsWith.push(options?.startsWith);
				return Promise.resolve({
					hasMore: false,
					items: makeAlbums(3),
				});
			},
		};

		const viewModel = {
			letterFilter: 'a',
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			transport,
			viewCache: makeTestViewCache(),
		};
		driver.renderComponent(AlbumsView, viewModel, undefined);

		await flushAsyncWork();
		await flushAsyncWork();

		expect(requestedStartsWith).toContain('a');
	});

	valdiIt('renders album titles from state', async (driver) => {
		const albums = [
			{
				artistId: 'artist-1',
				artistName: 'Artist One',
				id: 'album-1',
				name: 'First Album',
			},
			{
				artistId: 'artist-2',
				artistName: 'Artist Two',
				id: 'album-2',
				name: 'Second Album',
			},
		];
		const transport = {
			getAlbums: async () => ({
				hasMore: false,
				items: albums,
			}),
		};

		const viewModel = {
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			transport,
			viewCache: makeTestViewCache(),
		};
		const component = driver.renderComponent(AlbumsView, viewModel, undefined);
		component.setState({
			albums,
		});

		expect(component.state.albums.length).toBe(2);
		const labels = elementTypeFind(
			componentGetElements(component),
			IRenderedElementViewClass.Label,
		);
		const values = labels.map((label) => label.getAttribute('value'));
		expect(values).toContain('First Album');
		expect(values).toContain('Second Album');
	});

	valdiIt('pushes AlbumView when card is tapped', async (driver) => {
		const albums = [
			{
				artistId: 'artist-1',
				artistName: 'Artist One',
				id: 'album-1',
				name: 'First Album',
			},
		];
		const transport = {
			getAlbums: async () => ({
				hasMore: false,
				items: albums,
			}),
		};

		const navigationController = makeNavigationController();
		const viewModel = {
			navigationController,
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			transport,
			viewCache: makeTestViewCache(),
		};
		const component = driver.renderComponent(AlbumsView, viewModel, undefined);
		component.setState({
			albums,
		});

		const views = elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View);
		const firstCard = views.find(
			(view) => view.getAttribute('accessibilityLabel') === 'card-album-1',
		);
		firstCard?.getAttribute('onTap')?.(touchEvent);

		const { component: pushedComponent, viewModel: pushedViewModel } =
			navigationController.getPushed();
		expect(pushedComponent).toBe(AlbumView);
		expect(pushedViewModel?.album?.id).toBe('album-1');
	});

	valdiIt('opens context menu when card is long pressed', async (driver) => {
		const albums = [
			{
				artistId: 'artist-1',
				artistName: 'Artist One',
				id: 'album-1',
				name: 'First Album',
			},
		];
		const transport = {
			getAlbums: async () => ({
				hasMore: false,
				items: albums,
			}),
			getArtistLogoUrl: async () => null,
		};

		const viewModel = {
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			transport,
			viewCache: makeTestViewCache(),
		};
		const component = driver.renderComponent(AlbumsView, viewModel, undefined);
		component.setState({
			albums,
		});

		component.handleAlbumCardLongPress({
			id: 'album-1',
			kind: 'album',
		});

		expect(component.state.contextMenuCard).toEqual({
			album: albums[0],
			kind: 'album',
		});
	});

	valdiIt('opens add-to-playlist through the modal slot', async (driver) => {
		const albums = [
			{
				artistId: 'artist-1',
				artistName: 'Artist One',
				id: 'album-1',
				name: 'First Album',
			},
		];
		const transport = {
			getAlbums: async () => ({
				hasMore: false,
				items: albums,
			}),
			getArtistLogoUrl: async () => null,
			getPlaylists: async () => ({
				hasMore: false,
				items: [],
			}),
			getTracksByAlbum: async () => [
				{
					duration: 1,
					id: 'track-1',
					name: 'Track One',
				},
			],
			peekArtistLogoUrl: () => undefined,
		};

		const preferences = makePreferences();
		await preferences.setAnimationsEnabled(false);
		const viewModel = {
			logoColorCheckService: makeTestLogoColorCheckService(),
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences,
			toastService: {
				show: () => {},
			},
			transport,
			viewCache: makeTestViewCache(),
		};
		const component = driver.renderComponent(
			AlbumsViewWithSlot,
			viewModel as unknown as AlbumsViewModel,
			undefined,
		);
		await waitForLabel(component, 'card-album-1');

		longPressCard(component, 'card-album-1');
		findByLabel(component, 'card-context-add-to-playlist')?.getAttribute('onTap')?.(touchEvent);
		await waitForLabel(component, 'add-to-playlist-view');

		expect(findByLabel(component, 'add-to-playlist-view')).not.toBeUndefined();
	});

	valdiIt(
		'shows the nothing-downloaded empty state when offline with no albums',
		async (driver) => {
			const transport = {
				getAlbums: async () => ({
					hasMore: false,
					items: [],
				}),
			};

			const viewModel = {
				isOfflineMode: true,
				navigationController: makeNavigationController(),
				playbackStore: new PlaybackStore(),
				preferences: makePreferences(),
				transport,
				viewCache: makeTestViewCache(),
			};
			const component = driver.renderComponent(AlbumsView, viewModel, undefined);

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
		},
	);

	valdiIt('hides the empty state when offline albums are present', async (driver) => {
		const transport = {
			getAlbums: async () => ({
				hasMore: false,
				items: [
					{
						artistId: 'artist-1',
						artistName: 'Artist One',
						id: 'album-1',
						name: 'First Album',
					},
				],
			}),
		};

		const viewModel = {
			isOfflineMode: true,
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			transport,
			viewCache: makeTestViewCache(),
		};
		const component = driver.renderComponent(AlbumsView, viewModel, undefined);

		await flushAsyncWork();
		await flushAsyncWork();

		const views = elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View);
		const emptyState = views.find(
			(view) => view.getAttribute('accessibilityLabel') === 'library-empty-state',
		);
		expect(emptyState).toBeUndefined();
	});
});

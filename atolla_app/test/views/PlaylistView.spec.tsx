import 'jasmine/src/jasmine';
import { type AppServicesBag, appServices } from 'atolla_app/src/services/AppServices';
import { Preferences } from 'atolla_app/src/stores/Preferences';
import { PlaylistView, type PlaylistViewModel } from 'atolla_app/src/ui/views/PlaylistView';
import { setTestAppServices } from 'atolla_app/test/util/appServices';
import { makeTestViewCache } from 'atolla_app/test/util/viewCache';
import { TRACK_PAGE_SIZE } from 'atolla_core/src/utils/Pagination';
import { componentGetElements } from 'foundation/test/util/componentGetElements';
import { elementTypeFind } from 'foundation/test/util/elementTypeFind';
import { Component } from 'valdi_core/src/Component';
import { DetachedSlot } from 'valdi_core/src/slot/DetachedSlot';
import { DetachedSlotRenderer } from 'valdi_core/src/slot/DetachedSlotRenderer';
import { IRenderedElementViewClass } from 'valdi_test/test/IRenderedElementViewClass';
import { valdiIt } from 'valdi_test/test/JSXTestUtils';
import { makeTestLogoColorCheckService } from '../util/logoColorCheck';
import { touchEvent, touchEventWith } from '../util/testEvents';

class PlaylistViewWithSlot extends Component<PlaylistViewModel> {
	private slot = new DetachedSlot();

	onRender() {
		<view>
			<PlaylistView {...this.viewModel} modalSlot={this.slot} />
			<DetachedSlotRenderer detachedSlot={this.slot} />
		</view>;
	}
}

// renders resume awaiting test bodies mid-render, so a fixed flush count can observe a
// half-built tree; poll for the element instead
async function waitForLabel(
	component: Parameters<typeof componentGetElements>[0],
	label: string,
): Promise<void> {
	for (let i = 0; i < 50 && !findByLabel(component, label); i += 1) {
		await Promise.resolve();
	}
}

function longPressArtwork(component: Parameters<typeof componentGetElements>[0]): void {
	jasmine.clock().install();
	try {
		findByLabel(component, 'detail-header-artwork')?.getAttribute('onTouch')?.(
			touchEventWith({
				state: 0,
			}),
		);
		jasmine.clock().tick(500);
	} finally {
		jasmine.clock().uninstall();
	}
}

const mockNavigator = {
	dismiss: () => {},
	forceDisableDismissalGesture: () => {},
	pop: () => {},
	popToRoot: () => {},
	popToSelf: () => {},
	presentComponent: () => {},
	pushComponent: () => {},
};

const playbackStore = {
	subscribe: () => () => {},
	track: null,
};

const downloadService = {
	beginDownloadRequest: () => {},
	cancelDownloadRequest: () => {},
	downloadPlaylist: () => {},
	getPlaylistDownloadState: () => 'not_downloaded',
	removePlaylistDownload: () => {},
	subscribe: () => () => {},
};

const networkStatus = {
	getTransport: () => 'wifi',
	subscribe: () => () => {},
};

const paletteQueue = {
	enqueuePlaylistTracks: () => {},
};

const logoColorCheckService = makeTestLogoColorCheckService();

const preferences = new Preferences({
	fetchString: async () => '',
	storeString: async () => {},
});

async function flushAsyncWork() {
	for (let i = 0; i < 10; i += 1) {
		await Promise.resolve();
	}
}

const emptyTracksPage = async () => ({
	hasMore: false,
	items: [],
	totalCount: 0,
});

function findByLabel(
	component: Parameters<typeof componentGetElements>[0],
	accessibilityLabel: string,
) {
	return elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View).find(
		(view) => view.getAttribute('accessibilityLabel') === accessibilityLabel,
	);
}

// track paging keys off the trigger becoming visible, so a layout pass is not the signal to send
function scrollLoadMoreTriggerIntoView(
	component: Parameters<typeof componentGetElements>[0],
): void {
	findByLabel(component, 'playlist-load-more-trigger')?.getAttribute('onVisibilityChanged')?.(
		true,
		0,
	);
}

function makePagedTransport(totalTracks: number, failFromPage?: number) {
	const pagesRequested: Array<number> = [];
	const allTracks = Array.from(
		{
			length: totalTracks,
		},
		(_, index) => ({
			artistName: 'Fugazi',
			duration: 100 + index,
			id: `track-${index}`,
			name: `Track ${index}`,
			playlistItemId: `item-${index}`,
		}),
	);
	return {
		pagesRequested,
		transport: {
			getPlaylist: async () => ({
				id: 'playlist-1',
				name: 'Roadtrip',
			}),
			getTracksByPlaylist: async (_id: string, page: number, size: number) => {
				pagesRequested.push(page);
				if (failFromPage != null && page >= failFromPage) {
					throw new Error('page read failed');
				}
				const start = (page - 1) * size;
				return {
					hasMore: start + size < allTracks.length,
					items: allTracks.slice(start, start + size),
					totalCount: allTracks.length,
				};
			},
		},
	};
}

describe('PlaylistView', () => {
	valdiIt('self-heals the header image when the playlist has no imageUrl', async (driver) => {
		const playlist = {
			id: 'playlist-1',
			name: 'Roadtrip',
		};
		let getPlaylistCalls = 0;
		const transport = {
			getPlaylist: async () => {
				getPlaylistCalls += 1;
				return {
					id: 'playlist-1',
					imageUrl: 'https://p.png',
					name: 'Roadtrip',
				};
			},
			getTracksByPlaylist: emptyTracksPage,
		};

		const component = driver.renderComponent(
			PlaylistView,
			{
				downloadService,
				logoColorCheckService,
				networkStatus,
				paletteQueue,
				playbackStore,
				playlist,
				preferences,
				transport,
				viewCache: makeTestViewCache(),
			},
			{
				navigator: mockNavigator,
			},
		);
		component.setState({
			isLoading: false,
		});

		await flushAsyncWork();

		expect(getPlaylistCalls).toBe(1);
		expect(component.state.hydratedPlaylist?.imageUrl).toBe('https://p.png');
	});

	valdiIt('does not fetch the playlist when it already has an image', async (driver) => {
		const playlist = {
			id: 'playlist-1',
			imageUrl: 'https://existing.png',
			name: 'Roadtrip',
		};
		let getPlaylistCalls = 0;
		const transport = {
			getPlaylist: async () => {
				getPlaylistCalls += 1;
				return null;
			},
			getTracksByPlaylist: emptyTracksPage,
		};

		const component = driver.renderComponent(
			PlaylistView,
			{
				downloadService,
				logoColorCheckService,
				networkStatus,
				paletteQueue,
				playbackStore,
				playlist,
				preferences,
				transport,
				viewCache: makeTestViewCache(),
			},
			{
				navigator: mockNavigator,
			},
		);
		component.setState({
			isLoading: false,
		});

		await flushAsyncWork();

		expect(getPlaylistCalls).toBe(0);
		expect(component.state.hydratedPlaylist).toBeNull();
	});

	valdiIt('renders track rows from state', async (driver) => {
		const playlist = {
			id: 'playlist-1',
			name: 'Roadtrip',
		};
		const tracks = [
			{
				artistName: 'Artist One',
				duration: 120,
				id: 'track-1',
				name: 'Song One',
			},
			{
				artistName: 'Artist Two',
				duration: 90,
				id: 'track-2',
				name: 'Song Two',
			},
		];
		const transport = {
			getTracksByPlaylist: async () => ({
				hasMore: false,
				items: tracks,
				totalCount: tracks.length,
			}),
		};

		const component = driver.renderComponent(
			PlaylistView,
			{
				downloadService,
				logoColorCheckService,
				networkStatus,
				paletteQueue,
				playbackStore,
				playlist,
				preferences,
				transport,
				viewCache: makeTestViewCache(),
			},
			{
				navigator: mockNavigator,
			},
		);
		component.setState({
			isLoading: false,
			tracks,
		});

		expect(component.state.tracks.length).toBe(2);
		const labels = elementTypeFind(
			componentGetElements(component),
			IRenderedElementViewClass.Label,
		);
		const values = labels.map((label) => label.getAttribute('value'));
		expect(values).toContain('Song One');
		expect(values).toContain('Song Two');
	});

	valdiIt('renders track count and total duration in header', async (driver) => {
		const playlist = {
			id: 'playlist-1',
			name: 'Roadtrip',
		};
		const transport = {
			getTracksByPlaylist: async () => ({
				hasMore: false,
				items: [
					{
						artistName: 'Artist One',
						duration: 60,
						id: 'track-1',
						name: 'Song One',
					},
					{
						artistName: 'Artist Two',
						duration: 75,
						id: 'track-2',
						name: 'Song Two',
					},
				],
				totalCount: 2,
			}),
		};

		const component = driver.renderComponent(
			PlaylistView,
			{
				downloadService,
				logoColorCheckService,
				networkStatus,
				paletteQueue,
				playbackStore,
				playlist,
				preferences,
				transport,
				viewCache: makeTestViewCache(),
			},
			{
				navigator: mockNavigator,
			},
		);
		component.setState({
			isLoading: false,
			tracks: [
				{
					artistName: 'Artist One',
					duration: 60,
					id: 'track-1',
					name: 'Song One',
				},
				{
					artistName: 'Artist Two',
					duration: 75,
					id: 'track-2',
					name: 'Song Two',
				},
			],
		});

		const labels = elementTypeFind(
			componentGetElements(component),
			IRenderedElementViewClass.Label,
		);
		const values = labels.map((label) => label.getAttribute('value'));
		expect(values).toContain('2 tracks');
		expect(values).toContain('2:15');
	});

	// logos are resolved lazily wherever they are displayed, so the view holds none. downloads are
	// the one consumer that cannot resolve later, and must ask the resolver to fetch them
	valdiIt('resolves artist logos when downloading rather than holding them', async (driver) => {
		const tracks = [
			{
				artistId: 'artist-1',
				duration: 60,
				id: 'track-1',
				name: 'Song One',
			},
		];
		const logoCalls: Array<string> = [];
		const transport = {
			getArtistLogoUrl: async (artistId: string) => {
				logoCalls.push(artistId);
				return 'https://logo.png';
			},
			getArtistsByIds: async (ids: Array<string>) =>
				ids.map((id) => ({
					id,
					name: 'Artist One',
				})),
			getGenres: async () => [],
			getTrackCacheUrl: (id: string) => `https://stream/${id}`,
			getTracksByPlaylist: async () => ({
				hasMore: false,
				items: tracks,
				totalCount: 1,
			}),
		};
		type DownloadPayload = {
			tracks: Array<{
				artistLogoUrl: string | null;
			}>;
		};
		const downloaded: Array<DownloadPayload> = [];

		const component = driver.renderComponent(
			PlaylistView,
			{
				downloadService: {
					...downloadService,
					downloadPlaylist: (payload: DownloadPayload) => {
						downloaded.push(payload);
					},
				},
				logoColorCheckService,
				networkStatus,
				paletteQueue,
				playbackStore,
				playlist: {
					id: 'playlist-1',
					name: 'Roadtrip',
				},
				preferences,
				transport,
				viewCache: makeTestViewCache(),
			},
			{
				navigator: mockNavigator,
			},
		);
		await flushAsyncWork();
		expect(logoCalls).toEqual([]);

		findByLabel(component, 'detail-header-download-button')?.getAttribute('onTap')?.(touchEvent);
		for (let i = 0; i < 50 && downloaded.length === 0; i += 1) {
			await flushAsyncWork();
		}

		expect(logoCalls).toEqual([
			'artist-1',
		]);
		expect(downloaded.length).toBe(1);
		expect(downloaded[0].tracks[0].artistLogoUrl).toBe('https://logo.png');
	});

	// the spinner has to be up before the tracks are resolved, or an unrelated download's
	// notify re-reads the service and blips the control back to the download icon
	valdiIt('marks the download as requested on tap, before resolving', async (driver) => {
		const tracks = [
			{
				artistId: 'artist-1',
				duration: 60,
				id: 'track-1',
				name: 'Song One',
			},
		];
		let resolveLogo!: (url: string) => void;
		const transport = {
			getArtistLogoUrl: () => new Promise<string>((resolve) => (resolveLogo = resolve)),
			getArtistsByIds: async (ids: Array<string>) =>
				ids.map((id) => ({
					id,
					name: 'Artist One',
				})),
			getGenres: async () => [],
			getTrackCacheUrl: (id: string) => `https://stream/${id}`,
			getTracksByPlaylist: async () => ({
				hasMore: false,
				items: tracks,
				totalCount: 1,
			}),
		};
		const requests: Array<Array<string>> = [];

		const component = driver.renderComponent(
			PlaylistView,
			{
				downloadService: {
					...downloadService,
					beginDownloadRequest: (kind: string, id: string) =>
						requests.push([
							kind,
							id,
						]),
				},
				logoColorCheckService,
				networkStatus,
				paletteQueue,
				playbackStore,
				playlist: {
					id: 'playlist-1',
					name: 'Roadtrip',
				},
				preferences,
				transport,
				viewCache: makeTestViewCache(),
			},
			{
				navigator: mockNavigator,
			},
		);
		await flushAsyncWork();

		findByLabel(component, 'detail-header-download-button')?.getAttribute('onTap')?.(touchEvent);
		await flushAsyncWork();

		expect(requests).toEqual([
			[
				'playlist',
				'playlist-1',
			],
		]);

		resolveLogo('https://logo.png');
		await flushAsyncWork();
	});

	describe('header actions with only the first page loaded', () => {
		const totalTracks = TRACK_PAGE_SIZE * 2 + 1;

		async function waitUntil(condition: () => boolean): Promise<void> {
			for (let i = 0; i < 50 && !condition(); i += 1) {
				await flushAsyncWork();
			}
		}

		async function renderAndTap(
			driver: Parameters<Parameters<typeof valdiIt>[1]>[0],
			accessibilityLabel: string,
		) {
			const { transport } = makePagedTransport(totalTracks);
			const downloaded: Array<Array<unknown>> = [];
			const queued: Array<Array<unknown>> = [];
			const queuedPlaylistIds: Array<unknown> = [];
			const component = driver.renderComponent(
				PlaylistView,
				{
					downloadService: {
						...downloadService,
						downloadPlaylist: ({ tracks }: { tracks: Array<unknown> }) => downloaded.push(tracks),
					},
					logoColorCheckService,
					networkStatus,
					paletteQueue,
					playbackStore: {
						...playbackStore,
						addToQueue: (tracks: Array<unknown>, playlistIds: unknown) => {
							queued.push(tracks);
							queuedPlaylistIds.push(playlistIds);
						},
					},
					playlist: {
						id: 'playlist-1',
						name: 'Roadtrip',
					},
					preferences,
					transport: {
						...transport,
						getTrackCacheUrl: (id: string) => `https://stream/${id}`,
					},
					viewCache: makeTestViewCache(),
				},
				{
					navigator: mockNavigator,
				},
			);
			await flushAsyncWork();
			expect(component.state.tracks.length).toBe(TRACK_PAGE_SIZE);

			findByLabel(component, accessibilityLabel)?.getAttribute('onTap')?.(touchEvent);
			await waitUntil(() => downloaded.length > 0 || queued.length > 0);

			return {
				downloaded,
				queued,
				queuedPlaylistIds,
			};
		}

		valdiIt('downloads every track, not just the loaded page', async (driver) => {
			const { downloaded } = await renderAndTap(driver, 'detail-header-download-button');

			expect(downloaded.map((tracks) => tracks.length)).toEqual([
				totalTracks,
			]);
		});

		valdiIt('queues every track, not just the loaded page', async (driver) => {
			const { queued } = await renderAndTap(driver, 'detail-header-add-to-queue-button');

			expect(queued.map((tracks) => tracks.length)).toEqual([
				totalTracks,
			]);
		});

		valdiIt('queues every track with the playlist it came from', async (driver) => {
			const { queuedPlaylistIds } = await renderAndTap(driver, 'detail-header-add-to-queue-button');

			expect(queuedPlaylistIds).toEqual([
				Array(totalTracks).fill('playlist-1'),
			]);
		});
	});

	describe('demand-driven paging', () => {
		function render(driver: Parameters<Parameters<typeof valdiIt>[1]>[0], transport: unknown) {
			return driver.renderComponent(
				PlaylistView,
				{
					downloadService,
					logoColorCheckService,
					networkStatus,
					paletteQueue,
					playbackStore,
					playlist: {
						id: 'playlist-1',
						name: 'Roadtrip',
					},
					preferences,
					transport,
					viewCache: makeTestViewCache(),
				},
				{
					navigator: mockNavigator,
				},
			);
		}

		valdiIt('loads the next page when the trigger scrolls into view', async (driver) => {
			const { transport } = makePagedTransport(TRACK_PAGE_SIZE * 3);

			const component = render(driver, transport);
			await flushAsyncWork();
			expect(component.state.tracks.length).toBe(TRACK_PAGE_SIZE);

			scrollLoadMoreTriggerIntoView(component);
			await flushAsyncWork();

			expect(component.state.tracks.length).toBe(TRACK_PAGE_SIZE * 2);
		});

		valdiIt('offers a retry when the next page fails', async (driver) => {
			const { transport } = makePagedTransport(TRACK_PAGE_SIZE * 3, 2);

			const component = render(driver, transport);
			await flushAsyncWork();

			scrollLoadMoreTriggerIntoView(component);
			await flushAsyncWork();

			expect(component.state.nextPageFailed).toBe(true);
			expect(findByLabel(component, 'playlist-load-more-retry')).not.toBeUndefined();
			expect(findByLabel(component, 'playlist-load-more-trigger')).toBeUndefined();
		});

		valdiIt('retrying after a failure loads the page', async (driver) => {
			let failing = true;
			const allTracks = Array.from(
				{
					length: TRACK_PAGE_SIZE * 3,
				},
				(_, index) => ({
					artistName: 'Fugazi',
					duration: 100 + index,
					id: `track-${index}`,
					name: `Track ${index}`,
				}),
			);
			const transport = {
				getPlaylist: async () => ({
					id: 'playlist-1',
					name: 'Roadtrip',
				}),
				getTracksByPlaylist: async (_id: string, page: number, size: number) => {
					if (page > 1 && failing) {
						failing = false;
						throw new Error('page read failed');
					}
					const start = (page - 1) * size;
					return {
						hasMore: start + size < allTracks.length,
						items: allTracks.slice(start, start + size),
						totalCount: allTracks.length,
					};
				},
			};

			const component = render(driver, transport);
			await flushAsyncWork();
			scrollLoadMoreTriggerIntoView(component);
			await flushAsyncWork();
			expect(component.state.nextPageFailed).toBe(true);

			findByLabel(component, 'playlist-load-more-retry')?.getAttribute('onTap')?.(touchEvent);
			await flushAsyncWork();

			expect(component.state.nextPageFailed).toBe(false);
			expect(component.state.tracks.length).toBe(TRACK_PAGE_SIZE * 2);
		});
	});

	describe('connection mode changes', () => {
		const playlist = {
			id: 'playlist-1',
			imageUrl: 'https://p.png',
			name: 'Roadtrip',
		};

		afterEach(() => {
			appServices.clear();
		});

		valdiIt('reloads against the new transport when going online', async (driver) => {
			const component = driver.renderComponent(
				PlaylistView,
				{
					downloadService,
					logoColorCheckService,
					networkStatus,
					paletteQueue,
					playbackStore,
					playlist,
					preferences,
					transport: {
						getPlaylist: async () => null,
						getTracksByPlaylist: emptyTracksPage,
					},
					viewCache: makeTestViewCache(),
				},
				{
					navigator: mockNavigator,
				},
			);
			await flushAsyncWork();
			expect(component.state.tracks.length).toBe(0);

			const items = [
				{
					duration: 120,
					id: 'track-1',
					name: 'Song One',
					trackNumber: 1,
				},
			];
			setTestAppServices({
				transport: {
					getPlaylist: async () => null,
					getTracksByPlaylist: async () => ({
						hasMore: false,
						items,
						totalCount: 1,
					}),
				} as unknown as AppServicesBag['transport'],
			});
			await flushAsyncWork();

			expect(component.state.tracks.length).toBe(1);
			expect(component.state.tracks[0].name).toBe('Song One');
		});

		valdiIt('resets paging so the new transport is read from the first page', async (driver) => {
			const requestedPages: Array<number> = [];
			driver.renderComponent(
				PlaylistView,
				{
					downloadService,
					logoColorCheckService,
					networkStatus,
					paletteQueue,
					playbackStore,
					playlist,
					preferences,
					transport: {
						getPlaylist: async () => null,
						getTracksByPlaylist: emptyTracksPage,
					},
					viewCache: makeTestViewCache(),
				},
				{
					navigator: mockNavigator,
				},
			);
			await flushAsyncWork();

			setTestAppServices({
				transport: {
					getPlaylist: async () => null,
					getTracksByPlaylist: async (_id: string, page: number) => {
						requestedPages.push(page);
						return {
							hasMore: false,
							items: [],
							totalCount: 0,
						};
					},
				} as unknown as AppServicesBag['transport'],
			});
			await flushAsyncWork();

			// paging is 1-based, so a reset cursor re-reads page 1 rather than appending page 2
			expect(requestedPages).toEqual([
				1,
			]);
		});

		valdiIt('does not reload when the transport is unchanged', async (driver) => {
			let getTracksByPlaylistCalls = 0;
			const transport = {
				getPlaylist: async () => null,
				getTracksByPlaylist: async () => {
					getTracksByPlaylistCalls += 1;
					return {
						hasMore: false,
						items: [],
						totalCount: 0,
					};
				},
			};

			driver.renderComponent(
				PlaylistView,
				{
					downloadService,
					logoColorCheckService,
					networkStatus,
					paletteQueue,
					playbackStore,
					playlist,
					preferences,
					transport,
					viewCache: makeTestViewCache(),
				},
				{
					navigator: mockNavigator,
				},
			);
			await flushAsyncWork();
			expect(getTracksByPlaylistCalls).toBe(1);

			// a download-progress notification carries the same transport, so it must not re-fetch
			setTestAppServices({
				transport: transport as unknown as AppServicesBag['transport'],
			});
			await flushAsyncWork();

			expect(getTracksByPlaylistCalls).toBe(1);
		});
	});
	describe('queueing from the playlist', () => {
		const tracks = [
			{
				duration: 100,
				id: 'track-a',
				name: 'Track A',
				playlistItemId: 'item-a',
			},
			{
				duration: 100,
				id: 'track-b',
				name: 'Track B',
				playlistItemId: 'item-b',
			},
		];

		async function render(
			driver: Parameters<Parameters<typeof valdiIt>[1]>[0],
			store: Record<string, unknown>,
		) {
			const menuPreferences = new Preferences({
				fetchString: async () => '',
				storeString: async () => {},
			});
			await menuPreferences.setAnimationsEnabled(false);
			const component = driver.renderComponent(
				PlaylistViewWithSlot,
				{
					downloadService,
					logoColorCheckService,
					networkStatus,
					paletteQueue,
					playbackStore: {
						...playbackStore,
						...store,
					},
					playlist: {
						id: 'playlist-1',
						name: 'Roadtrip',
					},
					preferences: menuPreferences,
					toastService: {
						show: () => {},
					},
					transport: {
						getPlaylist: async () => ({
							id: 'playlist-1',
							name: 'Roadtrip',
						}),
						getTracksByPlaylist: async () => ({
							hasMore: false,
							items: tracks,
							totalCount: 2,
						}),
					},
					viewCache: makeTestViewCache(),
				},
				{
					navigator: mockNavigator,
				},
			);
			await waitForLabel(component, 'track-row-swipe-region-playlist-track-track-b-1');
			return component;
		}

		valdiIt('plays a tapped track with the playlist it was played from', async (driver) => {
			const played: Array<unknown> = [];
			const component = await render(driver, {
				playTracks: (_: unknown, startIndex: number, playlistIds: unknown) =>
					played.push({
						playlistIds,
						startIndex,
					}),
			});

			findByLabel(component, 'track-row-swipe-region-playlist-track-track-b-1')?.getAttribute(
				'onTap',
			)?.(touchEvent);

			expect(played).toEqual([
				{
					playlistIds: [
						'playlist-1',
						'playlist-1',
					],
					startIndex: 1,
				},
			]);
		});

		valdiIt('queues from the track menu with the playlist', async (driver) => {
			const queued: Array<unknown> = [];
			const component = await render(driver, {
				playNext: (_: unknown, playlistIds: unknown) => queued.push(playlistIds),
			});

			jasmine.clock().install();
			try {
				findByLabel(component, 'track-row-swipe-region-playlist-track-track-a-0')?.getAttribute(
					'onTouch',
				)?.(
					touchEventWith({
						state: 0,
					}),
				);
				jasmine.clock().tick(500);
			} finally {
				jasmine.clock().uninstall();
			}
			await waitForLabel(component, 'track-context-play-next');
			findByLabel(component, 'track-context-play-next')?.getAttribute('onTap')?.(touchEvent);

			expect(queued).toEqual([
				[
					'playlist-1',
				],
			]);
		});
	});

	describe('header artwork context menu', () => {
		const hydrated = {
			id: 'playlist-1',
			imageUrl: 'https://p.png',
			name: 'Roadtrip',
		};

		async function renderWithSlot(overrides: Record<string, unknown>, driver: unknown) {
			const menuPreferences = new Preferences({
				fetchString: async () => '',
				storeString: async () => {},
			});
			await menuPreferences.setAnimationsEnabled(false);
			return (
				driver as {
					renderComponent: (
						c: unknown,
						vm: unknown,
						ctx: unknown,
					) => Parameters<typeof componentGetElements>[0];
				}
			).renderComponent(
				PlaylistViewWithSlot,
				{
					downloadService,
					logoColorCheckService,
					networkStatus,
					paletteQueue,
					playbackStore,
					playlist: {
						id: 'playlist-1',
						name: 'Roadtrip',
					},
					preferences: menuPreferences,
					toastService: {
						show: () => {},
					},
					transport: {
						getPlaylist: async () => hydrated,
						getPlaylists: async () => ({
							hasMore: false,
							items: [],
						}),
						getTracksByPlaylist: emptyTracksPage,
					},
					viewCache: makeTestViewCache(),
					...overrides,
				},
				{
					navigator: mockNavigator,
				},
			);
		}

		valdiIt('opens the card context menu on artwork long press', async (driver) => {
			const component = await renderWithSlot({}, driver);
			await waitForLabel(component, 'detail-header-artwork');
			expect(findByLabel(component, 'detail-header-artwork')).not.toBeUndefined();

			longPressArtwork(component);
			await waitForLabel(component, 'card-context-menu');

			expect(findByLabel(component, 'card-context-menu')).not.toBeUndefined();
			expect(findByLabel(component, 'card-context-pin')).not.toBeUndefined();
			expect(findByLabel(component, 'card-context-instant-mix')).not.toBeUndefined();
		});

		// the view hydrates the entity it was pushed with; the menu must pin that, not the partial
		valdiIt('pins the hydrated entity', async (driver) => {
			const pinned: Array<unknown> = [];
			const pinnedItemsStore = {
				isPinned: () => false,
				pin: (item: unknown) => {
					pinned.push(item);
					return Promise.resolve();
				},
				subscribe: () => () => {},
				unpin: () => Promise.resolve(),
			};
			const component = await renderWithSlot(
				{
					pinnedItemsStore,
				},
				driver,
			);
			await waitForLabel(component, 'detail-header-artwork');

			longPressArtwork(component);
			await waitForLabel(component, 'card-context-pin');
			findByLabel(component, 'card-context-pin')?.getAttribute('onTap')?.(touchEvent);

			expect(pinned).toEqual([
				{
					kind: 'playlist',
					playlist: hydrated,
				},
			]);
		});
	});
});

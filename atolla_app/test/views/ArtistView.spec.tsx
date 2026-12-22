import 'jasmine/src/jasmine';
import { type AppServicesBag, appServices } from 'atolla_app/src/services/AppServices';
import { Preferences } from 'atolla_app/src/stores/Preferences';
import { theme } from 'atolla_app/src/theme';
import { DetailHeader } from 'atolla_app/src/ui/components/DetailHeader';
import { RefreshableScroll } from 'atolla_app/src/ui/components/RefreshableScroll';
import { ArtistView, type ArtistViewModel } from 'atolla_app/src/ui/views/ArtistView';
import { setTestAppServices } from 'atolla_app/test/util/appServices';
import { makeTestViewCache } from 'atolla_app/test/util/viewCache';
import { componentGetElements } from 'foundation/test/util/componentGetElements';
import { componentTypeFind } from 'foundation/test/util/componentTypeFind';
import { elementTypeFind } from 'foundation/test/util/elementTypeFind';
import { Component } from 'valdi_core/src/Component';
import { DetachedSlot } from 'valdi_core/src/slot/DetachedSlot';
import { DetachedSlotRenderer } from 'valdi_core/src/slot/DetachedSlotRenderer';
import { IRenderedElementViewClass } from 'valdi_test/test/IRenderedElementViewClass';
import { valdiIt } from 'valdi_test/test/JSXTestUtils';
import {
	makeDeferredLogoColorCheckService,
	makeTestLogoColorCheckService,
} from '../util/logoColorCheck';
import { touchEvent, touchEventWith } from '../util/testEvents';

class ArtistViewWithSlot extends Component<ArtistViewModel> {
	private slot = new DetachedSlot();

	onRender() {
		<view>
			<ArtistView {...this.viewModel} modalSlot={this.slot} />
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

// renders resume awaiting test bodies mid-render, so a fixed flush count can observe a
// half-built tree; poll for the element instead
async function waitForLabel(component: unknown, label: string): Promise<void> {
	for (let i = 0; i < 50 && !findByLabel(component, label); i += 1) {
		await Promise.resolve();
	}
}

function longPress(component: unknown, label: string): void {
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

const mockNavigator = {
	dismiss: () => {},
	forceDisableDismissalGesture: () => {},
	pop: () => {},
	popToRoot: () => {},
	popToSelf: () => {},
	presentComponent: () => {},
	pushComponent: () => {},
};

const downloadService = {
	getArtistDownloadState: () => 'not_downloaded',
	subscribe: () => () => {},
};

const playbackStore = {
	subscribe: () => () => {},
	track: null,
};

const networkStatus = {
	getTransport: () => 'wifi',
	subscribe: () => () => {},
};

const paletteQueue = {
	enqueueAlbums: () => {},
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

function baseTransport() {
	return {
		getAlbumsByArtist: async () => [],
		getArtist: async () => null,
		getArtistTopTracks: async () => [],
		getTracksByArtist: async () => [],
	};
}

describe('ArtistView', () => {
	valdiIt('self-heals the header image and logo when the artist has neither', async (driver) => {
		const artist = {
			id: 'artist-1',
			name: 'Artist One',
		};
		let getArtistCalls = 0;
		const transport = {
			...baseTransport(),
			getArtist: async () => {
				getArtistCalls += 1;
				return {
					id: 'artist-1',
					imageUrl: 'https://a.png',
					logoUrl: 'https://l.png',
					name: 'Artist One',
				};
			},
		};

		const component = driver.renderComponent(
			ArtistView,
			{
				artist,
				downloadService,
				logoColorCheckService,
				networkStatus,
				paletteQueue,
				playbackStore,
				preferences,
				transport,
				viewCache: makeTestViewCache(),
			},
			{
				navigator: mockNavigator,
			},
		);
		component.setState({
			albumsLoaded: true,
			topTracksLoaded: true,
		});

		await flushAsyncWork();

		expect(getArtistCalls).toBe(1);
		expect(component.state.hydratedArtist?.imageUrl).toBe('https://a.png');
		expect(component.state.hydratedArtist?.logoUrl).toBe('https://l.png');
	});

	valdiIt('shows a changed logo after a pull to refresh', async (driver) => {
		const artist = {
			id: 'artist-1',
			imageUrl: 'https://a.png',
			logoUrl: 'https://l.png?tag=old',
			name: 'Artist One',
		};
		let serverLogoUrl = 'https://l.png?tag=old';
		const transport = {
			...baseTransport(),
			getArtist: async () => ({
				...artist,
				logoUrl: serverLogoUrl,
			}),
		};

		const component = driver.renderComponent(
			ArtistView,
			{
				artist,
				downloadService,
				logoColorCheckService,
				networkStatus,
				paletteQueue,
				playbackStore,
				preferences,
				transport,
				viewCache: makeTestViewCache(),
			},
			{
				navigator: mockNavigator,
			},
		);
		await flushAsyncWork();

		serverLogoUrl = 'https://l.png?tag=new';
		componentTypeFind(component, RefreshableScroll)[0].viewModel.onRefresh();
		await flushAsyncWork();

		expect(componentTypeFind(component, DetailHeader)[0].viewModel.logoSource).toBe(
			'https://l.png?tag=new',
		);
	});

	valdiIt('tints a black artist logo white as soon as its color is checked', async (driver) => {
		const artist = {
			id: 'artist-1',
			imageUrl: 'https://a.png',
			logoUrl: 'https://l.png',
			name: 'Artist One',
		};
		const logoColorCheck = makeDeferredLogoColorCheckService();
		const component = driver.renderComponent(
			ArtistView,
			{
				artist,
				downloadService,
				logoColorCheckService: logoColorCheck.service,
				networkStatus,
				paletteQueue,
				playbackStore,
				preferences,
				transport: baseTransport(),
				viewCache: makeTestViewCache(),
			},
			{
				navigator: mockNavigator,
			},
		);
		await flushAsyncWork();
		expect(componentTypeFind(component, DetailHeader)[0].viewModel.logoTint).toBeUndefined();

		logoColorCheck.resolveColor('black');
		await flushAsyncWork();

		expect(componentTypeFind(component, DetailHeader)[0].viewModel.logoTint).toBe(
			theme.colors.pureWhite,
		);
	});

	valdiIt('addresses top track artwork by album id', async (driver) => {
		const artist = {
			id: 'artist-1',
			imageUrl: 'https://a.png',
			logoUrl: 'https://l.png',
			name: 'Artist One',
		};
		const topTrack = {
			albumId: 'album-1',
			albumImageUrl: 'https://album.png',
			duration: 180,
			id: 'track-1',
			name: 'Top Track',
		};
		const transport = {
			...baseTransport(),
			getArtistTopTracks: async () => [
				topTrack,
			],
		};

		const component = driver.renderComponent(
			ArtistView,
			{
				artist,
				downloadService,
				logoColorCheckService,
				networkStatus,
				paletteQueue,
				playbackStore,
				preferences,
				transport,
				viewCache: makeTestViewCache(),
			},
			{
				navigator: mockNavigator,
			},
		);
		await flushAsyncWork();

		const sources = elementTypeFind(
			componentGetElements(component),
			IRenderedElementViewClass.Image,
		).map((image) => image.getAttribute('src'));

		expect(
			sources.some(
				(src) => typeof src === 'string' && src.includes('c=album_art_thumb&id=album-1'),
			),
		).toBe(true);
	});

	describe('connection mode changes', () => {
		const artist = {
			id: 'artist-1',
			imageUrl: 'https://a.png',
			logoUrl: 'https://l.png',
			name: 'Artist One',
		};

		afterEach(() => {
			appServices.clear();
		});

		valdiIt('reloads against the new transport when going online', async (driver) => {
			const component = driver.renderComponent(
				ArtistView,
				{
					artist,
					downloadService,
					logoColorCheckService,
					networkStatus,
					paletteQueue,
					playbackStore,
					preferences,
					transport: {
						...baseTransport(),
						getArtist: async () => null,
					},
					viewCache: makeTestViewCache(),
				},
				{
					navigator: mockNavigator,
				},
			);
			await flushAsyncWork();
			expect(component.state.topTracks.length).toBe(0);

			const topTracks = [
				{
					duration: 120,
					id: 'track-1',
					name: 'Song One',
					trackNumber: 1,
				},
			];
			setTestAppServices({
				transport: {
					...baseTransport(),
					getArtist: async () => null,
					getArtistTopTracks: async () => topTracks,
				} as unknown as AppServicesBag['transport'],
			});
			await flushAsyncWork();

			expect(component.state.topTracks.length).toBe(1);
			expect(component.state.topTracks[0].name).toBe('Song One');
		});

		valdiIt('does not reload when the transport is unchanged', async (driver) => {
			let getArtistTopTracksCalls = 0;
			const transport = {
				...baseTransport(),
				getArtist: async () => null,
				getArtistTopTracks: async () => {
					getArtistTopTracksCalls += 1;
					return [];
				},
			};

			driver.renderComponent(
				ArtistView,
				{
					artist,
					downloadService,
					logoColorCheckService,
					networkStatus,
					paletteQueue,
					playbackStore,
					preferences,
					transport,
					viewCache: makeTestViewCache(),
				},
				{
					navigator: mockNavigator,
				},
			);
			await flushAsyncWork();
			expect(getArtistTopTracksCalls).toBe(1);

			// a download-progress notification carries the same transport, so it must not re-fetch
			setTestAppServices({
				transport: transport as unknown as AppServicesBag['transport'],
			});
			await flushAsyncWork();

			expect(getArtistTopTracksCalls).toBe(1);
		});
	});

	describe('header artwork context menu', () => {
		const artist = {
			id: 'artist-1',
			name: 'Artist One',
		};
		const album = {
			artistId: 'artist-1',
			artistName: 'Artist One',
			id: 'album-1',
			name: 'First Album',
		};

		async function renderWithSlot(overrides: Record<string, unknown>, driver: unknown) {
			const menuPreferences = new Preferences({
				fetchString: async () => '',
				storeString: async () => {},
			});
			await menuPreferences.setAnimationsEnabled(false);
			return (
				driver as {
					renderComponent: (c: unknown, vm: unknown, ctx: unknown) => unknown;
				}
			).renderComponent(
				ArtistViewWithSlot,
				{
					artist,
					downloadService,
					logoColorCheckService,
					networkStatus,
					paletteQueue,
					playbackStore,
					preferences: menuPreferences,
					toastService: {
						show: () => {},
					},
					transport: {
						...baseTransport(),
						getAlbumsByArtist: async () => [
							album,
						],
						getArtist: async () => null,
						getArtistLogoUrl: async () => null,
						getPlaylists: async () => ({
							hasMore: false,
							items: [],
						}),
						getTracksByAlbum: async () => [],
						peekArtistLogoUrl: () => undefined,
					},
					viewCache: makeTestViewCache(),
					...overrides,
				},
				{
					navigator: mockNavigator,
				},
			);
		}

		valdiIt('opens an artist context menu, not an album one', async (driver) => {
			const component = await renderWithSlot({}, driver);
			await waitForLabel(component, 'detail-header-artwork');
			expect(findByLabel(component, 'detail-header-artwork')).not.toBeUndefined();

			longPress(component, 'detail-header-artwork');
			await waitForLabel(component, 'card-context-menu');

			expect(findByLabel(component, 'card-context-menu')).not.toBeUndefined();
			// the album entity row only renders for an album card, so its absence proves the
			// header opened the artist's own menu rather than the album grid's
			expect(findByLabel(component, 'card-context-menu-album')).toBeUndefined();
		});

		valdiIt('pins the artist from the header menu', async (driver) => {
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

			longPress(component, 'detail-header-artwork');
			await waitForLabel(component, 'card-context-pin');
			findByLabel(component, 'card-context-pin')?.getAttribute('onTap')?.(touchEvent);

			expect(pinned).toEqual([
				{
					artist,
					kind: 'artist',
				},
			]);
		});

		// the album grid's menu keeps its own bookkeeping; the header path must not touch it
		valdiIt('leaves the album grid menu state untouched', async (driver) => {
			const component = await renderWithSlot({}, driver);
			await waitForLabel(component, 'card-album-1');
			expect(findByLabel(component, 'card-album-1')).not.toBeUndefined();

			longPress(component, 'card-album-1');
			await waitForLabel(component, 'card-context-menu');
			// the album grid's menu really opened, so its bookkeeping is populated
			expect(findByLabel(component, 'card-context-menu-album')).not.toBeUndefined();
			findByLabel(component, 'card-context-backdrop')?.getAttribute('onTap')?.(touchEvent);
			await waitForLabel(component, 'nothing-matches-this');

			longPress(component, 'detail-header-artwork');
			await waitForLabel(component, 'card-context-menu');

			// a stale album card would resurface the album entity row here
			expect(findByLabel(component, 'card-context-menu')).not.toBeUndefined();
			expect(findByLabel(component, 'card-context-menu-album')).toBeUndefined();
		});
	});

	describe('header buttons', () => {
		const artist = {
			id: 'artist-1',
			name: 'Artist One',
		};
		const artistTracks = [
			{
				duration: 180,
				id: 'track-1',
				name: 'Newest',
			},
			{
				duration: 180,
				id: 'track-2',
				name: 'Middle',
			},
			{
				duration: 180,
				id: 'track-3',
				name: 'Oldest',
			},
		];
		const topTrack = {
			duration: 180,
			id: 'track-2',
			name: 'Middle',
		};
		const album = {
			artistId: 'artist-1',
			artistName: 'Artist One',
			id: 'album-1',
			name: 'Album One',
		};

		function makeHeaderPlaybackStore() {
			const store = {
				addToQueue: (
					tracks: Array<{
						id: string;
					}>,
				) => {
					store.queued.push(tracks.map((track) => track.id));
				},
				played: [] as Array<Array<string>>,
				playTracks: (
					tracks: Array<{
						id: string;
					}>,
				) => {
					store.played.push(tracks.map((track) => track.id));
				},
				queued: [] as Array<Array<string>>,
				subscribe: () => () => {},
				track: null,
			};
			return store;
		}

		function renderArtist(
			driver: unknown,
			transport: Record<string, unknown>,
			headerPlaybackStore: unknown = playbackStore,
		) {
			return (
				driver as {
					renderComponent: (c: unknown, vm: unknown, ctx: unknown) => unknown;
				}
			).renderComponent(
				ArtistView,
				{
					artist,
					downloadService,
					logoColorCheckService,
					networkStatus,
					paletteQueue,
					playbackStore: headerPlaybackStore,
					preferences,
					toastService: {
						show: () => {},
					},
					transport: {
						...baseTransport(),
						...transport,
					},
					viewCache: makeTestViewCache(),
				},
				{
					navigator: mockNavigator,
				},
			);
		}

		function header(component: unknown) {
			return componentTypeFind(component as never, DetailHeader)[0].viewModel;
		}

		valdiIt('does not load every track by the artist when the page opens', async (driver) => {
			let getTracksByArtistCalls = 0;
			renderArtist(driver, {
				getArtistTopTracks: async () => [
					topTrack,
				],
				getTracksByArtist: async () => {
					getTracksByArtistCalls += 1;
					return artistTracks;
				},
			});
			await flushAsyncWork();

			expect(getTracksByArtistCalls).toBe(0);
		});

		valdiIt(
			'shows play, shuffle and add to queue when the artist has top tracks',
			async (driver) => {
				const component = renderArtist(driver, {
					getArtistTopTracks: async () => [
						topTrack,
					],
				});
				await flushAsyncWork();

				expect(header(component).onPlay).toBeDefined();
				expect(header(component).onShuffle).toBeDefined();
				expect(header(component).onAddToQueue).toBeDefined();
			},
		);

		valdiIt('shows play, shuffle and add to queue when the artist has albums', async (driver) => {
			const component = renderArtist(driver, {
				getAlbumsByArtist: async () => [
					album,
				],
			});
			await flushAsyncWork();

			expect(header(component).onPlay).toBeDefined();
			expect(header(component).onShuffle).toBeDefined();
			expect(header(component).onAddToQueue).toBeDefined();
		});

		valdiIt(
			'hides play, shuffle and add to queue when the artist has no albums or top tracks',
			async (driver) => {
				const component = renderArtist(driver, {});
				await flushAsyncWork();

				expect(header(component).onPlay).toBeUndefined();
				expect(header(component).onShuffle).toBeUndefined();
				expect(header(component).onAddToQueue).toBeUndefined();
			},
		);

		valdiIt('plays every track by the artist when play is tapped', async (driver) => {
			const store = makeHeaderPlaybackStore();
			const component = renderArtist(
				driver,
				{
					getArtistTopTracks: async () => [
						topTrack,
					],
					getTracksByArtist: async () => artistTracks,
				},
				store,
			);
			await flushAsyncWork();

			header(component).onPlay?.();
			await flushAsyncWork();

			expect(store.played).toEqual([
				[
					'track-1',
					'track-2',
					'track-3',
				],
			]);
		});

		valdiIt('shuffles every track by the artist when shuffle is tapped', async (driver) => {
			const store = makeHeaderPlaybackStore();
			const component = renderArtist(
				driver,
				{
					getArtistTopTracks: async () => [
						topTrack,
					],
					getTracksByArtist: async () => artistTracks,
				},
				store,
			);
			await flushAsyncWork();

			header(component).onShuffle?.();
			await flushAsyncWork();

			expect(store.played.length).toBe(1);
			expect(
				[
					...store.played[0],
				].sort(),
			).toEqual([
				'track-1',
				'track-2',
				'track-3',
			]);
		});

		valdiIt(
			'adds every track by the artist to the queue when add to queue is tapped',
			async (driver) => {
				const store = makeHeaderPlaybackStore();
				const component = renderArtist(
					driver,
					{
						getArtistTopTracks: async () => [
							topTrack,
						],
						getTracksByArtist: async () => artistTracks,
					},
					store,
				);
				await flushAsyncWork();

				await header(component).onAddToQueue?.();

				expect(store.queued).toEqual([
					[
						'track-1',
						'track-2',
						'track-3',
					],
				]);
			},
		);
	});

	describe('top tracks', () => {
		const artist = {
			id: 'artist-1',
			name: 'Artist One',
		};
		const shownTopTracks = [
			{
				duration: 180,
				id: 'track-1',
				name: 'Most Played',
			},
			{
				duration: 180,
				id: 'track-2',
				name: 'Second Most Played',
			},
			{
				duration: 180,
				id: 'track-3',
				name: 'Third Most Played',
			},
		];

		function renderWithTopTracks(
			driver: unknown,
			requestedLimits: Array<number>,
			topTracksPlaybackStore: unknown,
		) {
			return (
				driver as {
					renderComponent: (c: unknown, vm: unknown, ctx: unknown) => unknown;
				}
			).renderComponent(
				ArtistView,
				{
					artist,
					downloadService,
					logoColorCheckService,
					networkStatus,
					paletteQueue,
					playbackStore: topTracksPlaybackStore,
					preferences,
					transport: {
						...baseTransport(),
						getArtistTopTracks: async (_artistId: string, limit: number) => {
							requestedLimits.push(limit);
							return shownTopTracks;
						},
					},
					viewCache: makeTestViewCache(),
				},
				{
					navigator: mockNavigator,
				},
			);
		}

		valdiIt('asks for the five top tracks it shows', async (driver) => {
			const requestedLimits: Array<number> = [];
			renderWithTopTracks(driver, requestedLimits, playbackStore);
			await flushAsyncWork();

			expect(requestedLimits).toEqual([
				5,
			]);
		});

		valdiIt(
			'plays the shown top tracks from the tapped one and asks for up to 500 more',
			async (driver) => {
				const requestedLimits: Array<number> = [];
				const played: Array<{
					startIndex: number;
					trackIds: Array<string>;
				}> = [];
				const topTracksPlaybackStore = {
					addToQueue: () => {},
					playTracks: (
						tracks: Array<{
							id: string;
						}>,
						startIndex: number,
					) => {
						played.push({
							startIndex,
							trackIds: tracks.map((track) => track.id),
						});
					},
					setQueueFiller: () => {},
					subscribe: () => () => {},
					track: null,
					trackIndex: 0,
					tracks: [],
				};
				const component = renderWithTopTracks(driver, requestedLimits, topTracksPlaybackStore);
				const row = 'track-row-swipe-region-artist-top-track-track-2-1';
				await waitForLabel(component, row);

				findByLabel(component, row)?.getAttribute('onTap')?.(touchEvent);

				expect(played).toEqual([
					{
						startIndex: 1,
						trackIds: [
							'track-1',
							'track-2',
							'track-3',
						],
					},
				]);
				expect(requestedLimits).toEqual([
					5,
					500,
				]);
			},
		);
	});

	describe('top track menu', () => {
		const artist = {
			id: 'artist-1',
			name: 'Artist One',
		};
		const collaborationTrack = {
			artistId: 'artist-1',
			artistIds: [
				'artist-1',
				'artist-2',
			],
			artistName: 'Artist One',
			artistNames: [
				'Artist One',
				'Artist Two',
			],
			duration: 180,
			id: 'track-1',
			name: 'Top Track',
		};

		async function openTrackMenu(driver: unknown, navigatedArtistIds: Array<string>) {
			const menuPreferences = new Preferences({
				fetchString: async () => '',
				storeString: async () => {},
			});
			await menuPreferences.setAnimationsEnabled(false);
			const component = (
				driver as {
					renderComponent: (c: unknown, vm: unknown, ctx: unknown) => unknown;
				}
			).renderComponent(
				ArtistViewWithSlot,
				{
					artist,
					downloadService,
					logoColorCheckService,
					networkStatus,
					onNavigateToArtist: (artistId: string) => navigatedArtistIds.push(artistId),
					paletteQueue,
					playbackStore,
					preferences: menuPreferences,
					toastService: {
						show: () => {},
					},
					transport: {
						...baseTransport(),
						getArtistLogoUrl: async () => null,
						getArtistTopTracks: async () => [
							collaborationTrack,
						],
						peekArtistLogoUrl: () => null,
					},
					viewCache: makeTestViewCache(),
				},
				{
					navigator: mockNavigator,
				},
			);
			const row = 'track-row-swipe-region-artist-top-track-track-1-0';
			await waitForLabel(component, row);
			longPress(component, row);
			await waitForLabel(component, 'track-context-artist-logo');

			return component;
		}

		valdiIt('only closes the menu when the page artist is tapped', async (driver) => {
			const navigatedArtistIds: Array<string> = [];
			const component = await openTrackMenu(driver, navigatedArtistIds);
			const pageArtistSlot = findByLabel(component, 'track-context-artist-logo');

			pageArtistSlot?.getAttribute('onTap')?.(touchEvent);

			expect(pageArtistSlot).not.toBeUndefined();
			expect(navigatedArtistIds).toEqual([]);
		});

		valdiIt('opens a collaborator tapped in the menu', async (driver) => {
			const navigatedArtistIds: Array<string> = [];
			const component = await openTrackMenu(driver, navigatedArtistIds);

			findByLabel(component, 'track-context-artist-logo-2')?.getAttribute('onTap')?.(touchEvent);

			expect(navigatedArtistIds).toEqual([
				'artist-2',
			]);
		});
	});

	describe('collaboration download', () => {
		valdiIt('downloads the other artists credited on the page artist albums', async (driver) => {
			const splitAlbum = {
				artistId: 'band-1',
				artistIds: [
					'band-1',
					'band-2',
				],
				artistName: 'First Band',
				genres: [],
				id: 'split',
				imageUrl: 'https://art.png',
				name: 'Split',
			};
			const requestedArtistIds: Array<Array<string>> = [];
			const downloads: Array<{
				creditedArtists?: Array<{
					id: string;
				}>;
			}> = [];
			const component = driver.renderComponent(
				ArtistView,
				{
					artist: {
						id: 'band-2',
						logoUrl: 'https://logo/band-2.png',
						name: 'Second Band',
					},
					downloadService: {
						...downloadService,
						beginDownloadRequest: () => {},
						cancelDownloadRequest: () => {},
						downloadArtistAlbums: (payload: (typeof downloads)[number]) => {
							downloads.push(payload);
						},
					},
					logoColorCheckService,
					networkStatus,
					paletteQueue,
					playbackStore,
					preferences,
					transport: {
						...baseTransport(),
						getAlbumsByArtist: async () => [
							splitAlbum,
						],
						getArtistsByIds: async (ids: Array<string>) => {
							requestedArtistIds.push(ids);
							return ids.map((id) => ({
								id,
								name: id,
							}));
						},
						getGenres: async () => [],
						getTrackCacheUrl: (id: string) => `https://stream/${id}`,
						getTracksByAlbum: async () => [
							{
								albumArtistIds: [
									'band-1',
									'band-2',
								],
								artistId: 'band-1',
								artistIds: [
									'band-1',
									'band-2',
								],
								duration: 60,
								id: 'split-1',
								name: 'Song One',
							},
						],
					},
					viewCache: makeTestViewCache(),
				},
				{
					navigator: mockNavigator,
				},
			);
			await flushAsyncWork();

			findByLabel(component, 'detail-header-download-button')?.getAttribute('onTap')?.(touchEvent);
			for (let i = 0; i < 50 && downloads.length === 0; i += 1) {
				await flushAsyncWork();
			}

			expect(requestedArtistIds).toEqual([
				[
					'band-1',
				],
			]);
			expect(downloads[0]?.creditedArtists?.map((artist) => artist.id)).toEqual([
				'band-1',
			]);
		});
	});
});

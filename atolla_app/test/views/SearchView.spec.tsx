import 'jasmine/src/jasmine';
import type { AudioMuseMatch } from 'atolla_app/src/integrations/audiomuse/Models';
import type { AudioMuseTransport } from 'atolla_app/src/integrations/audiomuse/Transport';
import Strings from 'atolla_app/src/Strings';
import type { LyricsService } from 'atolla_app/src/services/LyricsService';
import { ToastService } from 'atolla_app/src/services/ToastService';
import { Preferences } from 'atolla_app/src/stores/Preferences';
import { AlbumView } from 'atolla_app/src/ui/views/AlbumView';
import { ArtistView } from 'atolla_app/src/ui/views/ArtistView';
import { PlaylistView } from 'atolla_app/src/ui/views/PlaylistView';
import { SearchView } from 'atolla_app/src/ui/views/SearchView';
import type { SearchResults } from 'atolla_core/src/models/Search';
import { PlaybackStore } from 'atolla_player/src/stores/Playback';
import { componentGetElements } from 'foundation/test/util/componentGetElements';
import { elementTypeFind } from 'foundation/test/util/elementTypeFind';
import type { CancelablePromise } from 'valdi_core/src/CancelablePromise';
import { IRenderedElementViewClass } from 'valdi_test/test/IRenderedElementViewClass';
import { InstrumentedComponentJSX, valdiIt } from 'valdi_test/test/JSXTestUtils';
import { editTextEvent, touchEvent } from '../util/testEvents';

async function flushAsyncWork(): Promise<void> {
	for (let i = 0; i < 10; i++) {
		await Promise.resolve();
	}
}

function makeAudioMuse(
	lyricsMatches: Array<AudioMuseMatch> | null = null,
	descriptionMatches: Array<AudioMuseMatch> = [],
): AudioMuseTransport | null {
	return lyricsMatches === null
		? null
		: {
				forYouMix: () => Promise.resolve([]),
				searchDescription: () => Promise.resolve(descriptionMatches),
				searchLyrics: () => Promise.resolve(lyricsMatches),
			};
}

function closeMatches(count: number): Array<AudioMuseMatch> {
	return Array.from(
		{
			length: count,
		},
		(_, index) => ({
			item_id: `close-${index}`,
			similarity: 0.9 - index * 0.01,
		}),
	);
}

function mixCardView(component: SearchView) {
	return elementTypeFind(
		component.renderer.getComponentRootElements(component, true),
		IRenderedElementViewClass.View,
	).find((view) => view.getAttribute('accessibilityId') === 'card-search-description-mix');
}

function makeLyricsService(matches: Array<string> = []): LyricsService {
	return {
		findPhrase: () => Promise.resolve(matches),
	} as unknown as LyricsService;
}

function makePreferences(): Preferences {
	return new Preferences({
		fetchString: async () => '',
		storeString: async () => {},
	});
}

function makeSearchStore(initialRecent: Array<string> = []) {
	let recent: Array<string> = [
		...initialRecent,
	];
	return {
		addRecentSearch: (term: string) => {
			recent = [
				term,
				...recent.filter((value) => value.toLowerCase() !== term.toLowerCase()),
			].slice(0, 5);
			return Promise.resolve(recent);
		},
		getRecentSearches: () => Promise.resolve(recent),
	};
}

function makeNavigationController() {
	let pushedComponent: unknown = null;
	let pushedViewModel: unknown = null;
	return {
		getPushed: () => ({
			component: pushedComponent,
			viewModel: pushedViewModel,
		}),
		push: (component: unknown, viewModel: unknown) => {
			pushedComponent = component;
			pushedViewModel = viewModel;
		},
	};
}

// the clear button is a TappableIcon child component, so the lookup has to walk the subtree
function clearButtonView(component: SearchView) {
	return elementTypeFind(
		component.renderer.getComponentRootElements(component, true),
		IRenderedElementViewClass.View,
	).find((view) => view.getAttribute('accessibilityId') === 'search-clear');
}

describe('SearchView', () => {
	valdiIt('starts with an empty query', async (driver) => {
		const viewModel = {
			audioMuse: makeAudioMuse(),
			lyricsService: makeLyricsService(),
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			searchStore: makeSearchStore(),
			transport: {
				search: () =>
					Promise.resolve({
						albums: [],
						artists: [],
						playlists: [],
						tracks: [],
					}),
			},
		};
		const component = driver.renderComponent(SearchView, viewModel, undefined);

		expect(component.state.query).toBe('');
	});

	valdiIt('updates query state when textfield changes', async (driver) => {
		const viewModel = {
			audioMuse: makeAudioMuse(),
			lyricsService: makeLyricsService(),
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			searchStore: makeSearchStore(),
			transport: {
				search: () =>
					Promise.resolve({
						albums: [],
						artists: [],
						playlists: [],
						tracks: [],
					}),
			},
		};
		const component = driver.renderComponent(SearchView, viewModel, undefined);
		const textField = elementTypeFind(
			componentGetElements(component),
			IRenderedElementViewClass.TextField,
		)[0];

		textField.getAttribute('onChange')?.(editTextEvent('dream pop'));

		expect(component.state.query).toBe('dream pop');
	});

	valdiIt('hides the clear button while the query is empty', async (driver) => {
		const viewModel = {
			audioMuse: makeAudioMuse(),
			lyricsService: makeLyricsService(),
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			searchStore: makeSearchStore(),
			transport: {
				search: () =>
					Promise.resolve({
						albums: [],
						artists: [],
						playlists: [],
						tracks: [],
					}),
			},
		};
		const component = driver.renderComponent(SearchView, viewModel, undefined);

		expect(clearButtonView(component)).toBeUndefined();
	});

	valdiIt('shows the clear button once the query has text', async (driver) => {
		const viewModel = {
			audioMuse: makeAudioMuse(),
			lyricsService: makeLyricsService(),
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			searchStore: makeSearchStore(),
			transport: {
				search: () =>
					Promise.resolve({
						albums: [],
						artists: [],
						playlists: [],
						tracks: [],
					}),
			},
		};
		const component = driver.renderComponent(SearchView, viewModel, undefined);
		const textField = elementTypeFind(
			componentGetElements(component),
			IRenderedElementViewClass.TextField,
		)[0];

		textField.getAttribute('onChange')?.(editTextEvent('dream pop'));
		await flushAsyncWork();

		expect(clearButtonView(component)).toBeTruthy();
	});

	valdiIt(
		'clears the query but keeps the results when the clear button is tapped',
		async (driver) => {
			const viewModel = {
				audioMuse: makeAudioMuse(),
				lyricsService: makeLyricsService(),
				navigationController: makeNavigationController(),
				playbackStore: new PlaybackStore(),
				preferences: makePreferences(),
				searchStore: makeSearchStore(),
				transport: {
					search: () =>
						Promise.resolve({
							albums: [],
							artists: [],
							playlists: [],
							tracks: [],
						}),
				},
			};
			const component = driver.renderComponent(SearchView, viewModel, undefined);
			component.setState({
				query: 'dream pop',
				results: {
					albums: [
						{
							artistId: 'a',
							artistName: 'a',
							id: 'a',
							name: 'a',
						},
					],
					artists: [],
					playlists: [],
					tracks: [],
				},
				status: 'success',
			});
			await flushAsyncWork();

			clearButtonView(component)?.getAttribute('onTap')?.(touchEvent);
			await flushAsyncWork();

			expect(component.state.query).toBe('');
			expect(component.state.status).toBe('success');
			expect(component.state.results.albums.length).toBe(1);
		},
	);

	valdiIt('refocuses the input after clearing', async (driver) => {
		const focus = spyOn(
			SearchView.prototype as unknown as {
				focusSearchInput: () => void;
			},
			'focusSearchInput',
		);
		const viewModel = {
			audioMuse: makeAudioMuse(),
			lyricsService: makeLyricsService(),
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			searchStore: makeSearchStore(),
			transport: {
				search: () =>
					Promise.resolve({
						albums: [],
						artists: [],
						playlists: [],
						tracks: [],
					}),
			},
		};
		const component = driver.renderComponent(SearchView, viewModel, undefined);
		component.setState({
			query: 'dream pop',
		});
		await flushAsyncWork();

		clearButtonView(component)?.getAttribute('onTap')?.(touchEvent);

		expect(focus).toHaveBeenCalledTimes(1);
	});

	valdiIt('does not search when submit is empty and clears results', async (driver) => {
		let calls = 0;
		const viewModel = {
			audioMuse: makeAudioMuse(),
			lyricsService: makeLyricsService(),
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			searchStore: makeSearchStore(),
			transport: {
				search: () => {
					calls += 1;
					return Promise.resolve({
						albums: [],
						artists: [],
						playlists: [],
						tracks: [],
					});
				},
			},
		};
		const component = driver.renderComponent(SearchView, viewModel, undefined);
		component.setState({
			results: {
				albums: [
					{
						artistId: 'a',
						artistName: 'a',
						id: 'a',
						name: 'a',
					},
				],
				artists: [],
				playlists: [],
				tracks: [],
			},
			status: 'success',
		});

		component.handleSubmitSearch('   ');
		await flushAsyncWork();

		expect(calls).toBe(0);
		expect(component.state.status).toBe('idle');
		expect(component.state.results.albums).toEqual([]);
	});

	// these submit tests resolve an async search that calls setState; on the shared driver
	// renderer that re-enters ('Already rendering'), so they root-mount SearchView via
	// InstrumentedComponentJSX, which renders on its own renderer like production
	valdiIt('submits search and stores recent terms', async () => {
		const searchCalls: Array<string> = [];
		const viewModel = {
			audioMuse: makeAudioMuse(),
			lyricsService: makeLyricsService(),
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			searchStore: makeSearchStore(),
			transport: {
				search: (query: string) => {
					searchCalls.push(query);
					return Promise.resolve({
						albums: [
							{
								artistId: 'artist-1',
								artistName: 'Converge',
								id: 'album-1',
								name: 'Jane Doe',
							},
						],
						artists: [],
						playlists: [],
						tracks: [
							{
								duration: 123,
								id: 'track-1',
								name: 'Jane Doe',
							},
						],
					});
				},
			},
		};
		const component = InstrumentedComponentJSX.create(
			SearchView,
			viewModel,
			undefined,
		).getComponent();

		component.handleSubmitSearch('jane');
		expect(component.state.status).toBe('loading');
		await flushAsyncWork();

		expect(searchCalls).toEqual([
			'jane',
		]);
		expect(component.state.status).toBe('success');
		expect(component.state.recentSearches[0]).toBe('jane');
	});

	valdiIt('lists lyrics matches after the name matches', async () => {
		const viewModel = {
			audioMuse: makeAudioMuse(),
			lyricsService: makeLyricsService([
				'lyrics-match',
			]),
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			searchStore: makeSearchStore(),
			transport: {
				getTracksByIds: () =>
					Promise.resolve([
						{
							duration: 200,
							id: 'lyrics-match',
							name: 'Lyrics Match',
						},
					]),
				search: () =>
					Promise.resolve({
						albums: [],
						artists: [],
						playlists: [],
						tracks: [
							{
								duration: 123,
								id: 'title-match',
								name: 'Title Match',
							},
						],
					}),
			},
		};
		const component = InstrumentedComponentJSX.create(
			SearchView,
			viewModel,
			undefined,
		).getComponent();

		component.handleSubmitSearch('when I turn the page');
		await flushAsyncWork();

		expect(component.state.status).toBe('success');
		expect(component.state.results.tracks.map((track) => track.id)).toEqual([
			'title-match',
			'lyrics-match',
		]);
	});

	valdiIt('lists audiomuse lyrics matches after the local lyrics matches', async () => {
		const viewModel = {
			audioMuse: makeAudioMuse([
				{
					item_id: 'audiomuse-match',
					similarity: 0.7,
				},
			]),
			lyricsService: makeLyricsService([
				'lyrics-match',
			]),
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			searchStore: makeSearchStore(),
			transport: {
				getTracksByIds: (ids: Array<string>) =>
					Promise.resolve(
						ids.map((id) => ({
							duration: 200,
							id,
							name: id,
						})),
					),
				search: () =>
					Promise.resolve({
						albums: [],
						artists: [],
						playlists: [],
						tracks: [],
					}),
			},
		};
		const component = InstrumentedComponentJSX.create(
			SearchView,
			viewModel,
			undefined,
		).getComponent();

		component.handleSubmitSearch('when I turn the page');
		await flushAsyncWork();

		expect(component.state.results.tracks.map((track) => track.id)).toEqual([
			'lyrics-match',
			'audiomuse-match',
		]);
	});

	valdiIt('cancels the prior in-flight search when a new query is submitted', async () => {
		const canceledQueries: Array<string> = [];
		const viewModel = {
			audioMuse: makeAudioMuse(),
			lyricsService: makeLyricsService(),
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			searchStore: makeSearchStore(),
			transport: {
				search: (query: string) => {
					// never resolves, so the request is still in-flight when superseded
					const pending = new Promise<SearchResults>(() => {}) as CancelablePromise<SearchResults>;
					pending.cancel = () => canceledQueries.push(query);
					return pending;
				},
			},
		};
		const component = InstrumentedComponentJSX.create(
			SearchView,
			viewModel,
			undefined,
		).getComponent();

		component.handleSubmitSearch('first');
		component.handleSubmitSearch('second');
		await flushAsyncWork();

		expect(canceledQueries).toEqual([
			'first',
		]);
	});

	valdiIt('stays silent when a superseded search rejects on cancel', async () => {
		const viewModel = {
			audioMuse: makeAudioMuse(),
			lyricsService: makeLyricsService(),
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			searchStore: makeSearchStore(),
			transport: {
				search: () => {
					let rejectRequest: (error: unknown) => void = () => {};
					const pending = new Promise<SearchResults>((_resolve, reject) => {
						rejectRequest = reject;
					}) as CancelablePromise<SearchResults>;
					pending.cancel = () => rejectRequest(new Error('Request was cancelled'));
					return pending;
				},
			},
		};
		const component = InstrumentedComponentJSX.create(
			SearchView,
			viewModel,
			undefined,
		).getComponent();

		component.handleSubmitSearch('first');
		component.handleSubmitSearch('second');
		await flushAsyncWork();

		expect(component.state.errorMessage).toBeNull();
		expect(component.state.status).toBe('loading');
	});

	valdiIt('submits search from keyboard return', async () => {
		const searchCalls: Array<string> = [];
		const viewModel = {
			audioMuse: makeAudioMuse(),
			lyricsService: makeLyricsService(),
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			searchStore: makeSearchStore(),
			transport: {
				search: (query: string) => {
					searchCalls.push(query);
					return Promise.resolve({
						albums: [],
						artists: [],
						playlists: [],
						tracks: [],
					});
				},
			},
		};
		const component = InstrumentedComponentJSX.create(
			SearchView,
			viewModel,
			undefined,
		).getComponent();
		component.setState({
			query: 'burial',
		});
		const textField = elementTypeFind(
			componentGetElements(component),
			IRenderedElementViewClass.TextField,
		)[0];

		textField.getAttribute('onReturn')?.(editTextEvent(''));
		await flushAsyncWork();

		expect(searchCalls).toEqual([
			'burial',
		]);
	});

	valdiIt('accepts event-shaped submit payloads', async () => {
		const searchCalls: Array<string> = [];
		const viewModel = {
			audioMuse: makeAudioMuse(),
			lyricsService: makeLyricsService(),
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			searchStore: makeSearchStore(),
			transport: {
				search: (query: string) => {
					searchCalls.push(query);
					return Promise.resolve({
						albums: [],
						artists: [],
						playlists: [],
						tracks: [],
					});
				},
			},
		};
		const component = InstrumentedComponentJSX.create(
			SearchView,
			viewModel,
			undefined,
		).getComponent();

		component.handleSubmitSearch({
			nativeEvent: {
				text: 'shoegaze',
			},
		});
		await flushAsyncWork();

		expect(searchCalls).toEqual([
			'shoegaze',
		]);
		expect(component.state.lastSubmittedQuery).toBe('shoegaze');
	});

	valdiIt('opens artist/album/playlist views from tapped cards', async (driver) => {
		const navigationController = makeNavigationController();
		const viewModel = {
			audioMuse: makeAudioMuse(),
			lyricsService: makeLyricsService(),
			navigationController,
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			searchStore: makeSearchStore(),
			transport: {
				search: () =>
					Promise.resolve({
						albums: [],
						artists: [],
						playlists: [],
						tracks: [],
					}),
			},
		};
		const component = driver.renderComponent(SearchView, viewModel, undefined);

		component.setState({
			results: {
				albums: [
					{
						artistId: 'artist-1',
						artistName: 'Converge',
						id: 'album-1',
						name: 'Jane Doe',
					},
				],
				artists: [
					{
						id: 'artist-1',
						name: 'Converge',
					},
				],
				playlists: [
					{
						id: 'playlist-1',
						name: 'Converge Essentials',
					},
				],
				tracks: [],
			},
			status: 'success',
		});

		component.handleArtistTap('artist-1');
		expect(navigationController.getPushed().component).toBe(ArtistView);

		component.handleAlbumTap('album-1');
		expect(navigationController.getPushed().component).toBe(AlbumView);

		component.handlePlaylistTap('playlist-1');
		expect(navigationController.getPushed().component).toBe(PlaylistView);
	});

	valdiIt(
		'routes album/artist/playlist taps through app callback when provided',
		async (driver) => {
			const routed: Array<{
				kind: string;
			}> = [];
			const viewModel = {
				audioMuse: makeAudioMuse(),
				lyricsService: makeLyricsService(),
				navigationController: makeNavigationController(),
				onNavigateToLibraryResult: (target: { kind: string }) => routed.push(target),
				playbackStore: new PlaybackStore(),
				preferences: makePreferences(),
				searchStore: makeSearchStore(),
				transport: {
					search: () =>
						Promise.resolve({
							albums: [],
							artists: [],
							playlists: [],
							tracks: [],
						}),
				},
			};
			const component = driver.renderComponent(SearchView, viewModel, undefined);

			component.setState({
				results: {
					albums: [
						{
							artistId: 'artist-1',
							artistName: 'Converge',
							id: 'album-1',
							name: 'Jane Doe',
						},
					],
					artists: [
						{
							id: 'artist-1',
							name: 'Converge',
						},
					],
					playlists: [
						{
							id: 'playlist-1',
							name: 'Converge Essentials',
						},
					],
					tracks: [],
				},
				status: 'success',
			});

			component.handleAlbumTap('album-1');
			component.handleArtistTap('artist-1');
			component.handlePlaylistTap('playlist-1');

			expect(routed.map((entry) => entry.kind)).toEqual([
				'album',
				'artist',
				'playlist',
			]);
		},
	);

	valdiIt('plays only the tapped track from track list results', async (driver) => {
		const playbackStore = new PlaybackStore();
		const viewModel = {
			audioMuse: makeAudioMuse(),
			lyricsService: makeLyricsService(),
			navigationController: makeNavigationController(),
			playbackStore,
			preferences: makePreferences(),
			searchStore: makeSearchStore(),
			transport: {
				getArtistLogoUrl: () => Promise.resolve(null),
				search: () =>
					Promise.resolve({
						albums: [],
						artists: [],
						playlists: [],
						tracks: [],
					}),
			},
		};
		const component = driver.renderComponent(SearchView, viewModel, undefined);
		component.setState({
			results: {
				albums: [],
				artists: [],
				playlists: [],
				tracks: [
					{
						duration: 111,
						id: 'track-1',
						name: 'First',
					},
					{
						duration: 222,
						id: 'track-2',
						name: 'Second',
					},
				],
			},
			status: 'success',
		});

		component.handleTrackTap('track-2');

		expect(playbackStore.track?.id).toBe('track-2');
		expect(playbackStore.tracks.map((track) => track.id)).toEqual([
			'track-2',
		]);
		expect(playbackStore.isPlaying).toBe(true);
	});

	valdiIt('addresses track result artwork by album id', async (driver) => {
		const viewModel = {
			audioMuse: makeAudioMuse(),
			lyricsService: makeLyricsService(),
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			searchStore: makeSearchStore(),
			transport: {
				getArtistLogoUrl: () => Promise.resolve(null),
				search: () =>
					Promise.resolve({
						albums: [],
						artists: [],
						playlists: [],
						tracks: [],
					}),
			},
		};
		const component = driver.renderComponent(SearchView, viewModel, undefined);
		component.setState({
			results: {
				albums: [],
				artists: [],
				playlists: [],
				tracks: [
					{
						albumId: 'album-1',
						albumImageUrl: 'https://album.png',
						duration: 111,
						id: 'track-1',
						name: 'First',
					},
				],
			},
			status: 'success',
		});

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

	// all four tabs mount at first authed paint, so onCreate must not focus the (off-screen)
	// search field unless the search tab is the active one — otherwise launch pops the keyboard.
	// focus instead follows tab activation, which onViewModelUpdate drives on a false->true flip.
	valdiIt('does not focus the search input when mounted inactive', async () => {
		const focus = spyOn(
			SearchView.prototype as unknown as {
				focusSearchInput: () => void;
			},
			'focusSearchInput',
		);
		const viewModel = {
			active: false,
			audioMuse: makeAudioMuse(),
			lyricsService: makeLyricsService(),
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			searchStore: makeSearchStore(),
			transport: {
				search: () =>
					Promise.resolve({
						albums: [],
						artists: [],
						playlists: [],
						tracks: [],
					}),
			},
		};

		InstrumentedComponentJSX.create(SearchView, viewModel, undefined);
		await flushAsyncWork();

		expect(focus).not.toHaveBeenCalled();
	});

	valdiIt('focuses the search input when mounted active', async () => {
		const focus = spyOn(
			SearchView.prototype as unknown as {
				focusSearchInput: () => void;
			},
			'focusSearchInput',
		);
		const viewModel = {
			active: true,
			audioMuse: makeAudioMuse(),
			lyricsService: makeLyricsService(),
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			searchStore: makeSearchStore(),
			transport: {
				search: () =>
					Promise.resolve({
						albums: [],
						artists: [],
						playlists: [],
						tracks: [],
					}),
			},
		};

		InstrumentedComponentJSX.create(SearchView, viewModel, undefined);
		await flushAsyncWork();

		expect(focus).toHaveBeenCalledTimes(1);
	});

	valdiIt(
		'focuses once when the tab becomes active and not again while it stays active',
		async () => {
			const focus = spyOn(
				SearchView.prototype as unknown as {
					focusSearchInput: () => void;
				},
				'focusSearchInput',
			);
			const viewModel = {
				active: false,
				audioMuse: makeAudioMuse(),
				lyricsService: makeLyricsService(),
				navigationController: makeNavigationController(),
				playbackStore: new PlaybackStore(),
				preferences: makePreferences(),
				searchStore: makeSearchStore(),
				transport: {
					search: () =>
						Promise.resolve({
							albums: [],
							artists: [],
							playlists: [],
							tracks: [],
						}),
				},
			};
			const instrumented = InstrumentedComponentJSX.create(SearchView, viewModel, undefined);
			await flushAsyncWork();
			expect(focus).not.toHaveBeenCalled();

			instrumented.setViewModel({
				...viewModel,
				active: true,
			});
			await flushAsyncWork();
			expect(focus).toHaveBeenCalledTimes(1);

			instrumented.setViewModel({
				...viewModel,
				active: true,
			});
			await flushAsyncWork();
			expect(focus).toHaveBeenCalledTimes(1);
		},
	);

	valdiIt('renders search bar with accessibility labels', async (driver) => {
		const viewModel = {
			audioMuse: makeAudioMuse(),
			lyricsService: makeLyricsService(),
			navigationController: makeNavigationController(),
			playbackStore: new PlaybackStore(),
			preferences: makePreferences(),
			searchStore: makeSearchStore(),
			transport: {
				search: () =>
					Promise.resolve({
						albums: [],
						artists: [],
						playlists: [],
						tracks: [],
					}),
			},
		};
		const component = driver.renderComponent(SearchView, viewModel, undefined);
		const views = elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View);
		const searchBar = views.find(
			(view) => view.getAttribute('accessibilityLabel') === 'search-bar',
		);

		expect(searchBar).toBeTruthy();
	});

	describe('descriptive mix card', () => {
		function makeMixSearch(descriptionMatches: Array<AudioMuseMatch>) {
			let lookupsFail = false;
			const playbackStore = new PlaybackStore();
			const toastService = new ToastService();
			const viewModel = {
				audioMuse: makeAudioMuse([], descriptionMatches),
				lyricsService: makeLyricsService(),
				navigationController: makeNavigationController(),
				playbackStore,
				preferences: makePreferences(),
				searchStore: makeSearchStore(),
				toastService,
				transport: {
					getTracksByIds: (ids: Array<string>) =>
						lookupsFail
							? Promise.reject(new Error('server unreachable'))
							: Promise.resolve(
									[
										...ids,
									]
										.reverse()
										.map((id) => ({
											duration: 200,
											id,
											name: id,
										})),
								),
					search: () =>
						Promise.resolve({
							albums: [],
							artists: [],
							playlists: [],
							tracks: [],
						}),
				},
			};

			return {
				failLookups: () => {
					lookupsFail = true;
				},
				playbackStore,
				toastService,
				viewModel,
			};
		}

		valdiIt(
			'shows a card named after the search once more than 10 matches clear the threshold',
			async (driver) => {
				const { viewModel } = makeMixSearch(closeMatches(11));
				const component = driver.renderComponent(SearchView, viewModel, undefined);

				component.handleSubmitSearch('calm piano');
				await flushAsyncWork();

				expect(mixCardView(component)).toBeTruthy();
				expect(
					elementTypeFind(
						component.renderer.getComponentRootElements(component, true),
						IRenderedElementViewClass.Label,
					).some(
						(label) => label.getAttribute('value') === Strings.searchDescriptionMix('CALM PIANO'),
					),
				).toBe(true);
			},
		);

		valdiIt('shows no card when only 10 matches clear the threshold', async (driver) => {
			const { viewModel } = makeMixSearch(closeMatches(10));
			const component = driver.renderComponent(SearchView, viewModel, undefined);

			component.handleSubmitSearch('calm piano');
			await flushAsyncWork();

			expect(component.state.status).toBe('success');
			expect(mixCardView(component)).toBeUndefined();
		});

		valdiIt('plays every match in similarity order when tapped', async (driver) => {
			const matches = closeMatches(11);
			const { playbackStore, viewModel } = makeMixSearch(matches);
			const component = driver.renderComponent(SearchView, viewModel, undefined);
			component.handleSubmitSearch('calm piano');
			await flushAsyncWork();

			mixCardView(component)?.getAttribute('onTap')?.(touchEvent);
			await flushAsyncWork();

			expect(playbackStore.tracks.map((track) => track.id)).toEqual(
				matches.map((match) => match.item_id),
			);
			expect(playbackStore.track?.id).toBe('close-0');
		});

		valdiIt('says the mix failed when its tracks cannot be looked up', async (driver) => {
			const { failLookups, toastService, viewModel } = makeMixSearch(closeMatches(11));
			const component = driver.renderComponent(SearchView, viewModel, undefined);
			component.handleSubmitSearch('calm piano');
			await flushAsyncWork();
			failLookups();

			mixCardView(component)?.getAttribute('onTap')?.(touchEvent);
			await new Promise((resolve) => setTimeout(resolve, 0));

			expect(toastService.getCurrent()?.model.message).toBe(Strings.mixFailedToast());
		});
	});
});

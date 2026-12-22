import 'jasmine/src/jasmine';
import { theme } from 'atolla_app/src/theme';
import {
	CardContextMenu,
	type CardContextMenuCard,
} from 'atolla_app/src/ui/modals/CardContextMenu';
import type { Album } from 'atolla_core/src/models/Album';
import type { Genre } from 'atolla_core/src/models/Genre';
import type { Playlist } from 'atolla_core/src/models/Playlist';
import type { Track } from 'atolla_core/src/models/Track';
import type { Transport } from 'atolla_core/src/transports/Transport';
import type { PlaybackStore } from 'atolla_player/src/stores/Playback';
import { elementTypeFind } from 'foundation/test/util/elementTypeFind';
import { IRenderedElementViewClass } from 'valdi_test/test/IRenderedElementViewClass';
import { valdiIt } from 'valdi_test/test/JSXTestUtils';
import {
	makeDeferredLogoColorCheckService,
	makeTestLogoColorCheckService,
} from '../util/logoColorCheck';

const logoColorCheckService = makeTestLogoColorCheckService();

function mockTrack(id = 'track-1'): Track {
	return {
		duration: 180,
		id,
		name: `Track ${id}`,
	} as Track;
}

function mockAlbum(): Album {
	return {
		artistId: 'artist-1',
		artistName: 'Artist One',
		id: 'album-1',
		name: 'Album One',
	} as Album;
}

function mockGenre(): Genre {
	return {
		id: 'genre-1',
		name: 'Rock',
	} as Genre;
}

function mockPlaylist(): Playlist {
	return {
		id: 'playlist-1',
		name: 'Roadtrip',
	} as Playlist;
}

function mockTransport(overrides: Record<string, unknown> = {}): Transport {
	return {
		getArtistLogoUrl: () => Promise.resolve(null),
		getTracksByAlbum: () =>
			Promise.resolve([
				mockTrack(),
			]),
		getTracksByArtist: () =>
			Promise.resolve([
				mockTrack(),
			]),
		getTracksByGenre: () =>
			Promise.resolve({
				hasMore: false,
				items: [
					mockTrack(),
				],
				totalCount: 1,
			}),
		getTracksByPlaylist: () =>
			Promise.resolve({
				hasMore: false,
				items: [
					mockTrack(),
				],
			}),
		peekArtistLogoUrl: () => undefined,
		...overrides,
	} as unknown as Transport;
}

function mockToastService(): {
	show: jasmine.Spy;
} {
	return {
		show: jasmine.createSpy('show'),
	};
}

// drains the microtask queue so the fire-and-forget fetch chain settles
async function flush(): Promise<void> {
	for (let i = 0; i < 5; i++) {
		await Promise.resolve();
	}
}

type MenuInternal = Record<string, unknown>;

function getInternal(component: CardContextMenu): MenuInternal {
	return component as unknown as MenuInternal;
}

describe('CardContextMenu', () => {
	describe('handlePlay()', () => {
		valdiIt('plays the fetched tracks and dismisses with the toast', async (driver) => {
			const play = jasmine.createSpy('play');
			const onDismiss = jasmine.createSpy('onDismiss');
			const viewModel = {
				animationsEnabled: false,
				card: {
					album: mockAlbum(),
					kind: 'album',
				},
				logoColorCheckService,
				onDismiss,
				playbackStore: {
					play,
					playTracks: jasmine.createSpy('playTracks'),
					setArtistLogoUrl: jasmine.createSpy('setArtistLogoUrl'),
				} as unknown as PlaybackStore,
				transport: mockTransport(),
			};
			const component = driver.renderComponent(CardContextMenu, viewModel, undefined);

			(getInternal(component).handlePlay as () => void)();
			await flush();

			expect(play).toHaveBeenCalled();
			expect(onDismiss).toHaveBeenCalled();
		});

		valdiIt('applies the resolved artist logo to the now playing surface', async (driver) => {
			const setArtistLogoUrl = jasmine.createSpy('setArtistLogoUrl');
			const component = driver.renderComponent(
				CardContextMenu,
				{
					animationsEnabled: false,
					card: {
						album: mockAlbum(),
						kind: 'album',
					},
					logoColorCheckService,
					onDismiss: jasmine.createSpy('onDismiss'),
					playbackStore: {
						play: jasmine.createSpy('play'),
						setArtistLogoUrl,
					} as unknown as PlaybackStore,
					transport: mockTransport({
						getArtistLogoUrl: () => Promise.resolve('logo.png'),
					}),
				},
				undefined,
			);
			await flush();

			(getInternal(component).handlePlay as () => void)();
			await flush();

			expect(setArtistLogoUrl).toHaveBeenCalledWith('artist-1', 'logo.png');
		});

		valdiIt('swallows a rejected fetch: still dismisses and does not play', async (driver) => {
			const play = jasmine.createSpy('play');
			const onDismiss = jasmine.createSpy('onDismiss');
			const viewModel = {
				animationsEnabled: false,
				card: {
					album: mockAlbum(),
					kind: 'album',
				},
				logoColorCheckService,
				onDismiss,
				playbackStore: {
					play,
					playTracks: jasmine.createSpy('playTracks'),
					setArtistLogoUrl: jasmine.createSpy('setArtistLogoUrl'),
				} as unknown as PlaybackStore,
				transport: mockTransport({
					getTracksByAlbum: () => Promise.reject(new Error('boom')),
				}),
			};
			const component = driver.renderComponent(CardContextMenu, viewModel, undefined);

			(getInternal(component).handlePlay as () => void)();
			await flush();

			// a failed fetch must not surface as an unhandled rejection; the menu was already
			// dismissed optimistically and nothing is played
			expect(play).not.toHaveBeenCalled();
			expect(onDismiss).toHaveBeenCalled();
		});

		valdiIt('does not play an empty fetch result', async (driver) => {
			const play = jasmine.createSpy('play');
			const viewModel = {
				animationsEnabled: false,
				card: {
					album: mockAlbum(),
					kind: 'album',
				},
				logoColorCheckService,
				onDismiss: jasmine.createSpy('onDismiss'),
				playbackStore: {
					play,
					playTracks: jasmine.createSpy('playTracks'),
					setArtistLogoUrl: jasmine.createSpy('setArtistLogoUrl'),
				} as unknown as PlaybackStore,
				transport: mockTransport({
					getTracksByAlbum: () => Promise.resolve([]),
				}),
			};
			const component = driver.renderComponent(CardContextMenu, viewModel, undefined);

			(getInternal(component).handlePlay as () => void)();
			await flush();

			expect(play).not.toHaveBeenCalled();
		});
	});

	describe('handleShuffle()', () => {
		valdiIt('plays the album tracks in a shuffled order', async (driver) => {
			const play = jasmine.createSpy('play');
			const album = mockAlbum();
			const tracks = [
				'a',
				'b',
				'c',
				'd',
				'e',
			].map(mockTrack);
			const component = driver.renderComponent(
				CardContextMenu,
				{
					animationsEnabled: false,
					card: {
						album,
						kind: 'album',
					},
					logoColorCheckService,
					onDismiss: jasmine.createSpy('onDismiss'),
					playbackStore: {
						play,
						setArtistLogoUrl: jasmine.createSpy('setArtistLogoUrl'),
					} as unknown as PlaybackStore,
					transport: mockTransport({
						getTracksByAlbum: () => Promise.resolve(tracks),
					}),
				},
				undefined,
			);

			(getInternal(component).handleShuffle as () => void)();
			await flush();

			const played = play.calls.mostRecent().args[0] as Array<Track>;
			expect(played.length).toBe(tracks.length);
			expect(played.map((track) => track.id).sort()).toEqual([
				'a',
				'b',
				'c',
				'd',
				'e',
			]);
			expect(play.calls.mostRecent().args[1]).toBe(album);
		});

		valdiIt('plays every artist track rather than just the first page', async (driver) => {
			const playTracks = jasmine.createSpy('playTracks');
			const tracks = [
				'a',
				'b',
				'c',
			].map(mockTrack);
			const component = driver.renderComponent(
				CardContextMenu,
				{
					animationsEnabled: false,
					card: {
						artist: {
							id: 'artist-1',
							name: 'Artist One',
						},
						kind: 'artist',
					},
					logoColorCheckService,
					onDismiss: jasmine.createSpy('onDismiss'),
					playbackStore: {
						playTracks,
						setArtistLogoUrl: jasmine.createSpy('setArtistLogoUrl'),
					} as unknown as PlaybackStore,
					transport: mockTransport({
						getTracksByArtist: () => Promise.resolve(tracks),
					}),
				},
				undefined,
			);

			(getInternal(component).handleShuffle as () => void)();
			await flush();

			const played = playTracks.calls.mostRecent().args[0] as Array<Track>;
			expect(played.map((track) => track.id).sort()).toEqual([
				'a',
				'b',
				'c',
			]);
		});

		valdiIt('applies the resolved artist logo to the now playing surface', async (driver) => {
			const setArtistLogoUrl = jasmine.createSpy('setArtistLogoUrl');
			const component = driver.renderComponent(
				CardContextMenu,
				{
					animationsEnabled: false,
					card: {
						artist: {
							id: 'artist-1',
							logoUrl: 'logo.png',
							name: 'Artist One',
						},
						kind: 'artist',
					},
					logoColorCheckService,
					onDismiss: jasmine.createSpy('onDismiss'),
					playbackStore: {
						playTracks: jasmine.createSpy('playTracks'),
						setArtistLogoUrl,
					} as unknown as PlaybackStore,
					transport: mockTransport(),
				},
				undefined,
			);

			(getInternal(component).handleShuffle as () => void)();
			await flush();

			expect(setArtistLogoUrl).toHaveBeenCalledWith('artist-1', 'logo.png');
		});

		valdiIt('swallows a rejected fetch and still dismisses', async (driver) => {
			const play = jasmine.createSpy('play');
			const onDismiss = jasmine.createSpy('onDismiss');
			const component = driver.renderComponent(
				CardContextMenu,
				{
					animationsEnabled: false,
					card: {
						album: mockAlbum(),
						kind: 'album',
					},
					logoColorCheckService,
					onDismiss,
					playbackStore: {
						play,
						setArtistLogoUrl: jasmine.createSpy('setArtistLogoUrl'),
					} as unknown as PlaybackStore,
					transport: mockTransport({
						getTracksByAlbum: () => Promise.reject(new Error('boom')),
					}),
				},
				undefined,
			);

			(getInternal(component).handleShuffle as () => void)();
			await flush();

			expect(play).not.toHaveBeenCalled();
			expect(onDismiss).toHaveBeenCalled();
		});
	});

	describe('handleAddToQueue()', () => {
		valdiIt('swallows a rejected fetch and still dismisses', async (driver) => {
			const addToQueue = jasmine.createSpy('addToQueue');
			const onDismiss = jasmine.createSpy('onDismiss');
			const viewModel = {
				animationsEnabled: false,
				card: {
					album: mockAlbum(),
					kind: 'album',
				},
				logoColorCheckService,
				onDismiss,
				playbackStore: {
					addToQueue,
				} as unknown as PlaybackStore,
				toastService: mockToastService(),
				transport: mockTransport({
					getTracksByAlbum: () => Promise.reject(new Error('boom')),
				}),
			};
			const component = driver.renderComponent(CardContextMenu, viewModel, undefined);

			(getInternal(component).handleAddToQueue as () => void)();
			await flush();

			expect(addToQueue).not.toHaveBeenCalled();
			expect(onDismiss).toHaveBeenCalled();
		});
	});

	// the menu toasts itself rather than handing the message to its host, so every surface that
	// opens it reports the queue change — see the host coverage in HomeView.spec.tsx
	describe('queue toasts', () => {
		valdiIt('toasts when the card is queued to play next', async (driver) => {
			const toastService = mockToastService();
			const component = driver.renderComponent(
				CardContextMenu,
				{
					animationsEnabled: false,
					card: {
						album: mockAlbum(),
						kind: 'album',
					},
					logoColorCheckService,
					onDismiss: jasmine.createSpy('onDismiss'),
					playbackStore: {
						playNext: jasmine.createSpy('playNext'),
					} as unknown as PlaybackStore,
					toastService,
					transport: mockTransport(),
				},
				undefined,
			);

			(getInternal(component).handlePlayNext as () => void)();
			await flush();

			expect(toastService.show).toHaveBeenCalledWith({
				message: 'playing next',
				variant: 'success',
			});
		});

		valdiIt('toasts when the card is added to the queue', async (driver) => {
			const toastService = mockToastService();
			const component = driver.renderComponent(
				CardContextMenu,
				{
					animationsEnabled: false,
					card: {
						album: mockAlbum(),
						kind: 'album',
					},
					logoColorCheckService,
					onDismiss: jasmine.createSpy('onDismiss'),
					playbackStore: {
						addToQueue: jasmine.createSpy('addToQueue'),
					} as unknown as PlaybackStore,
					toastService,
					transport: mockTransport(),
				},
				undefined,
			);

			(getInternal(component).handleAddToQueue as () => void)();
			await flush();

			expect(toastService.show).toHaveBeenCalledWith({
				message: 'added to queue',
				variant: 'success',
			});
		});

		valdiIt('toasts when the card is added to up next', async (driver) => {
			const toastService = mockToastService();
			const component = driver.renderComponent(
				CardContextMenu,
				{
					animationsEnabled: false,
					card: {
						album: mockAlbum(),
						kind: 'album',
					},
					logoColorCheckService,
					onDismiss: jasmine.createSpy('onDismiss'),
					playbackStore: {
						addToUpNext: jasmine.createSpy('addToUpNext'),
					} as unknown as PlaybackStore,
					toastService,
					transport: mockTransport(),
				},
				undefined,
			);

			(getInternal(component).handleAddToUpNext as () => void)();
			await flush();

			expect(toastService.show).toHaveBeenCalledWith({
				message: 'added to up next',
				variant: 'success',
			});
		});
	});

	describe('paged playback (genre and playlist)', () => {
		function mockPagedStore() {
			const addToQueue = jasmine.createSpy('addToQueue');
			const addToUpNext = jasmine.createSpy('addToUpNext');
			const playNext = jasmine.createSpy('playNext');
			const playTracks = jasmine.createSpy('playTracks');
			const setQueueFiller = jasmine.createSpy('setQueueFiller');
			const store = {
				addToQueue,
				addToUpNext,
				playNext,
				playTracks,
				setQueueFiller,
				subscribe: () => () => {},
				trackIndex: 0,
				tracks: [] as Array<Track>,
			} as unknown as PlaybackStore;
			return {
				addToQueue,
				addToUpNext,
				playNext,
				playTracks,
				setQueueFiller,
				store,
			};
		}

		valdiIt(
			'genre Play streams the first page and registers a loader when more remain',
			async (driver) => {
				const { playTracks, setQueueFiller, store } = mockPagedStore();
				const page = [
					mockTrack('g1'),
				];
				const component = driver.renderComponent(
					CardContextMenu,
					{
						animationsEnabled: false,
						card: {
							genre: mockGenre(),
							kind: 'genre',
						},
						logoColorCheckService,
						onDismiss: jasmine.createSpy('onDismiss'),
						playbackStore: store,
						transport: mockTransport({
							getTracksByGenre: () =>
								Promise.resolve({
									hasMore: true,
									items: page,
									totalCount: 99,
								}),
						}),
					},
					undefined,
				);

				(getInternal(component).handlePlay as () => void)();
				await flush();

				expect(playTracks).toHaveBeenCalledWith(page, 0, [
					null,
				]);
				expect(setQueueFiller.calls.mostRecent().args[0]).not.toBeNull();
			},
		);

		valdiIt(
			'playlist Play streams the first page and registers a loader for a large playlist',
			async (driver) => {
				const { playTracks, setQueueFiller, store } = mockPagedStore();
				const page = [
					mockTrack('p1'),
					mockTrack('p2'),
				];
				const component = driver.renderComponent(
					CardContextMenu,
					{
						animationsEnabled: false,
						card: {
							kind: 'playlist',
							playlist: mockPlaylist(),
						},
						logoColorCheckService,
						onDismiss: jasmine.createSpy('onDismiss'),
						playbackStore: store,
						transport: mockTransport({
							getTracksByPlaylist: () =>
								Promise.resolve({
									hasMore: true,
									items: page,
									playlistId: 'playlist-1',
									totalCount: 600,
								}),
						}),
					},
					undefined,
				);

				(getInternal(component).handlePlay as () => void)();
				await flush();

				expect(playTracks).toHaveBeenCalledWith(page, 0, [
					'playlist-1',
					'playlist-1',
				]);
				expect(setQueueFiller.calls.mostRecent().args[0]).not.toBeNull();
			},
		);

		valdiIt(
			'paged Play does not register a loader when the first page is the last',
			async (driver) => {
				const { playTracks, setQueueFiller, store } = mockPagedStore();
				const page = [
					mockTrack('p1'),
				];
				const component = driver.renderComponent(
					CardContextMenu,
					{
						animationsEnabled: false,
						card: {
							kind: 'playlist',
							playlist: mockPlaylist(),
						},
						logoColorCheckService,
						onDismiss: jasmine.createSpy('onDismiss'),
						playbackStore: store,
						transport: mockTransport({
							getTracksByPlaylist: () =>
								Promise.resolve({
									hasMore: false,
									items: page,
									playlistId: 'playlist-1',
									totalCount: 1,
								}),
						}),
					},
					undefined,
				);

				(getInternal(component).handlePlay as () => void)();
				await flush();

				expect(playTracks).toHaveBeenCalledWith(page, 0, [
					'playlist-1',
				]);
				expect(setQueueFiller).not.toHaveBeenCalled();
			},
		);

		valdiIt(
			'genre Shuffle asks the server to randomise rather than shuffling a page',
			async (driver) => {
				const { playTracks, setQueueFiller, store } = mockPagedStore();
				const page = [
					mockTrack('g1'),
					mockTrack('g2'),
				];
				const getTracksByGenre = jasmine.createSpy('getTracksByGenre').and.returnValue(
					Promise.resolve({
						hasMore: true,
						items: page,
						totalCount: 99,
					}),
				);
				const component = driver.renderComponent(
					CardContextMenu,
					{
						animationsEnabled: false,
						card: {
							genre: mockGenre(),
							kind: 'genre',
						},
						logoColorCheckService,
						onDismiss: jasmine.createSpy('onDismiss'),
						playbackStore: store,
						transport: mockTransport({
							getTracksByGenre,
						}),
					},
					undefined,
				);

				(getInternal(component).handleShuffle as () => void)();
				await flush();

				expect(getTracksByGenre).toHaveBeenCalledWith('genre-1', 1, jasmine.any(Number), {
					sort: 'random',
				});
				expect(playTracks).toHaveBeenCalledWith(page, 0, [
					null,
					null,
				]);
				expect(setQueueFiller.calls.mostRecent().args[0]).not.toBeNull();
			},
		);

		valdiIt('playlist Shuffle randomises server side and registers a loader', async (driver) => {
			const { playTracks, setQueueFiller, store } = mockPagedStore();
			const page = [
				mockTrack('p1'),
			];
			const getTracksByPlaylist = jasmine.createSpy('getTracksByPlaylist').and.returnValue(
				Promise.resolve({
					hasMore: true,
					items: page,
					playlistId: 'playlist-1',
					totalCount: 600,
				}),
			);
			const component = driver.renderComponent(
				CardContextMenu,
				{
					animationsEnabled: false,
					card: {
						kind: 'playlist',
						playlist: mockPlaylist(),
					},
					logoColorCheckService,
					onDismiss: jasmine.createSpy('onDismiss'),
					playbackStore: store,
					transport: mockTransport({
						getTracksByPlaylist,
					}),
				},
				undefined,
			);

			(getInternal(component).handleShuffle as () => void)();
			await flush();

			expect(getTracksByPlaylist).toHaveBeenCalledWith('playlist-1', 1, jasmine.any(Number), {
				sort: 'random',
			});
			expect(playTracks).toHaveBeenCalledWith(page, 0, [
				'playlist-1',
			]);
			expect(setQueueFiller.calls.mostRecent().args[0]).not.toBeNull();
		});

		valdiIt(
			'paged Shuffle does not register a loader when the first page is the last',
			async (driver) => {
				const { playTracks, setQueueFiller, store } = mockPagedStore();
				const page = [
					mockTrack('g1'),
				];
				const component = driver.renderComponent(
					CardContextMenu,
					{
						animationsEnabled: false,
						card: {
							genre: mockGenre(),
							kind: 'genre',
						},
						logoColorCheckService,
						onDismiss: jasmine.createSpy('onDismiss'),
						playbackStore: store,
						transport: mockTransport({
							getTracksByGenre: () =>
								Promise.resolve({
									hasMore: false,
									items: page,
									totalCount: 1,
								}),
						}),
					},
					undefined,
				);

				(getInternal(component).handleShuffle as () => void)();
				await flush();

				expect(playTracks).toHaveBeenCalledWith(page, 0, [
					null,
				]);
				expect(setQueueFiller).not.toHaveBeenCalled();
			},
		);

		valdiIt(
			'genre Play Next queues a single bounded page after the current track',
			async (driver) => {
				const { playNext, store } = mockPagedStore();
				const page = [
					mockTrack('g1'),
					mockTrack('g2'),
				];
				const getTracksByGenre = jasmine.createSpy('getTracksByGenre').and.returnValue(
					Promise.resolve({
						hasMore: true,
						items: page,
						totalCount: 99,
					}),
				);
				const component = driver.renderComponent(
					CardContextMenu,
					{
						animationsEnabled: false,
						card: {
							genre: mockGenre(),
							kind: 'genre',
						},
						logoColorCheckService,
						onDismiss: jasmine.createSpy('onDismiss'),
						playbackStore: store,
						toastService: mockToastService(),
						transport: mockTransport({
							getTracksByGenre,
						}),
					},
					undefined,
				);

				(getInternal(component).handlePlayNext as () => void)();
				await flush();

				expect(getTracksByGenre).toHaveBeenCalledWith('genre-1', 1, jasmine.any(Number), undefined);
				expect(playNext).toHaveBeenCalledWith(page, [
					null,
					null,
				]);
			},
		);

		valdiIt('playlist Play Next queues a page with the playlist id', async (driver) => {
			const { playNext, store } = mockPagedStore();
			const page = [
				mockTrack('p1'),
				mockTrack('p2'),
			];
			const component = driver.renderComponent(
				CardContextMenu,
				{
					animationsEnabled: false,
					card: {
						kind: 'playlist',
						playlist: mockPlaylist(),
					},
					logoColorCheckService,
					onDismiss: jasmine.createSpy('onDismiss'),
					playbackStore: store,
					toastService: mockToastService(),
					transport: mockTransport({
						getTracksByPlaylist: () =>
							Promise.resolve({
								hasMore: false,
								items: page,
								playlistId: 'playlist-1',
							}),
					}),
				},
				undefined,
			);

			(getInternal(component).handlePlayNext as () => void)();
			await flush();

			expect(playNext).toHaveBeenCalledWith(page, [
				'playlist-1',
				'playlist-1',
			]);
		});

		valdiIt('playlist Add to Queue appends a single bounded page', async (driver) => {
			const { addToQueue, store } = mockPagedStore();
			const page = [
				mockTrack('p1'),
			];
			const getTracksByPlaylist = jasmine.createSpy('getTracksByPlaylist').and.returnValue(
				Promise.resolve({
					hasMore: true,
					items: page,
					playlistId: 'playlist-1',
					totalCount: 600,
				}),
			);
			const component = driver.renderComponent(
				CardContextMenu,
				{
					animationsEnabled: false,
					card: {
						kind: 'playlist',
						playlist: mockPlaylist(),
					},
					logoColorCheckService,
					onDismiss: jasmine.createSpy('onDismiss'),
					playbackStore: store,
					toastService: mockToastService(),
					transport: mockTransport({
						getTracksByPlaylist,
					}),
				},
				undefined,
			);

			(getInternal(component).handleAddToQueue as () => void)();
			await flush();

			expect(getTracksByPlaylist).toHaveBeenCalledWith(
				'playlist-1',
				1,
				jasmine.any(Number),
				undefined,
			);
			expect(addToQueue).toHaveBeenCalledWith(page, [
				'playlist-1',
			]);
		});

		valdiIt('playlist Add to Up Next inserts a single bounded page', async (driver) => {
			const { addToUpNext, store } = mockPagedStore();
			const page = [
				mockTrack('p1'),
			];
			const getTracksByPlaylist = jasmine.createSpy('getTracksByPlaylist').and.returnValue(
				Promise.resolve({
					hasMore: true,
					items: page,
					playlistId: 'playlist-1',
					totalCount: 600,
				}),
			);
			const component = driver.renderComponent(
				CardContextMenu,
				{
					animationsEnabled: false,
					card: {
						kind: 'playlist',
						playlist: mockPlaylist(),
					},
					logoColorCheckService,
					onDismiss: jasmine.createSpy('onDismiss'),
					playbackStore: store,
					toastService: mockToastService(),
					transport: mockTransport({
						getTracksByPlaylist,
					}),
				},
				undefined,
			);

			(getInternal(component).handleAddToUpNext as () => void)();
			await flush();

			expect(getTracksByPlaylist).toHaveBeenCalledWith(
				'playlist-1',
				1,
				jasmine.any(Number),
				undefined,
			);
			expect(addToUpNext).toHaveBeenCalledWith(page, [
				'playlist-1',
			]);
		});

		valdiIt('genre Add to Playlist hands over a paged track source', async (driver) => {
			const onAddToPlaylist = jasmine.createSpy('onAddToPlaylist');
			const page = [
				mockTrack('g1'),
				mockTrack('g2'),
			];
			const component = driver.renderComponent(
				CardContextMenu,
				{
					animationsEnabled: false,
					card: {
						genre: mockGenre(),
						kind: 'genre',
					},
					logoColorCheckService,
					onAddToPlaylist,
					onDismiss: jasmine.createSpy('onDismiss'),
					playbackStore: {} as unknown as PlaybackStore,
					transport: mockTransport({
						getTracksByGenre: () =>
							Promise.resolve({
								hasMore: false,
								items: page,
								totalCount: 2,
							}),
					}),
				},
				undefined,
			);

			(getInternal(component).handleAddToPlaylist as () => void)();
			await flush();

			expect(onAddToPlaylist).toHaveBeenCalled();
			const tracks = onAddToPlaylist.calls.mostRecent().args[0] as (
				p: number,
				s: number,
			) => Promise<{
				items: Array<Track>;
			}>;
			expect((await tracks(1, 200)).items).toEqual(page);
		});
	});

	describe('handleInstantMix()', () => {
		function instantMixViewModel(
			card: CardContextMenuCard,
			getInstantMix: jasmine.Spy,
		): {
			playTracks: jasmine.Spy;
			toastShow: jasmine.Spy;
			viewModel: Record<string, unknown>;
		} {
			const playTracks = jasmine.createSpy('playTracks');
			const toastShow = jasmine.createSpy('show');

			return {
				playTracks,
				toastShow,
				viewModel: {
					animationsEnabled: false,
					card,
					logoColorCheckService,
					onDismiss: jasmine.createSpy('onDismiss'),
					playbackStore: {
						playTracks,
					} as unknown as PlaybackStore,
					toastService: {
						show: toastShow,
					},
					transport: mockTransport({
						getInstantMix,
					}),
				},
			};
		}

		valdiIt('plays the fetched mix as a fresh queue', async (driver) => {
			const mix = [
				mockTrack('mix-1'),
				mockTrack('mix-2'),
			];
			const getInstantMix = jasmine
				.createSpy('getInstantMix')
				.and.returnValue(Promise.resolve(mix));
			const { playTracks, toastShow, viewModel } = instantMixViewModel(
				{
					album: mockAlbum(),
					kind: 'album',
				},
				getInstantMix,
			);
			const component = driver.renderComponent(CardContextMenu, viewModel, undefined);

			(getInternal(component).handleInstantMix as () => void)();
			await flush();

			expect(playTracks).toHaveBeenCalledWith(mix, 0);
			expect(toastShow).not.toHaveBeenCalled();
		});

		valdiIt('dismisses immediately rather than waiting for the mix', async (driver) => {
			const getInstantMix = jasmine
				.createSpy('getInstantMix')
				.and.returnValue(new Promise(() => {}));
			const { viewModel } = instantMixViewModel(
				{
					album: mockAlbum(),
					kind: 'album',
				},
				getInstantMix,
			);
			const component = driver.renderComponent(CardContextMenu, viewModel, undefined);

			(getInternal(component).handleInstantMix as () => void)();

			expect(viewModel.onDismiss as jasmine.Spy).toHaveBeenCalled();
		});

		valdiIt('seeds the mix from the card kind and entity id', async (driver) => {
			const cards: Array<{
				card: CardContextMenuCard;
				seed: {
					id: string;
					kind: string;
				};
			}> = [
				{
					card: {
						album: mockAlbum(),
						kind: 'album',
					},
					seed: {
						id: 'album-1',
						kind: 'album',
					},
				},
				{
					card: {
						artist: {
							id: 'artist-1',
							name: 'Artist One',
						},
						kind: 'artist',
					},
					seed: {
						id: 'artist-1',
						kind: 'artist',
					},
				},
				{
					card: {
						genre: mockGenre(),
						kind: 'genre',
					},
					seed: {
						id: 'genre-1',
						kind: 'genre',
					},
				},
				{
					card: {
						kind: 'playlist',
						playlist: mockPlaylist(),
					},
					seed: {
						id: 'playlist-1',
						kind: 'playlist',
					},
				},
			];

			for (const { card, seed } of cards) {
				const getInstantMix = jasmine.createSpy('getInstantMix').and.returnValue(
					Promise.resolve([
						mockTrack(),
					]),
				);
				const { viewModel } = instantMixViewModel(card, getInstantMix);
				const component = driver.renderComponent(CardContextMenu, viewModel, undefined);

				(getInternal(component).handleInstantMix as () => void)();
				await flush();

				expect(getInstantMix).toHaveBeenCalledWith(seed, jasmine.any(Number));
			}
		});

		valdiIt('toasts an error and plays nothing when the mix is empty', async (driver) => {
			const getInstantMix = jasmine.createSpy('getInstantMix').and.returnValue(Promise.resolve([]));
			const { playTracks, toastShow, viewModel } = instantMixViewModel(
				{
					genre: mockGenre(),
					kind: 'genre',
				},
				getInstantMix,
			);
			const component = driver.renderComponent(CardContextMenu, viewModel, undefined);

			(getInternal(component).handleInstantMix as () => void)();
			await flush();

			expect(playTracks).not.toHaveBeenCalled();
			expect(toastShow).toHaveBeenCalledWith({
				message: 'instant mix failed',
				variant: 'error',
			});
		});

		valdiIt('toasts an error when the mix fetch rejects', async (driver) => {
			const getInstantMix = jasmine
				.createSpy('getInstantMix')
				.and.returnValue(Promise.reject(new Error('boom')));
			const { playTracks, toastShow, viewModel } = instantMixViewModel(
				{
					album: mockAlbum(),
					kind: 'album',
				},
				getInstantMix,
			);
			const component = driver.renderComponent(CardContextMenu, viewModel, undefined);

			(getInternal(component).handleInstantMix as () => void)();
			await flush();

			expect(playTracks).not.toHaveBeenCalled();
			expect(toastShow).toHaveBeenCalledWith({
				message: 'instant mix failed',
				variant: 'error',
			});
		});
	});

	describe('artist logo', () => {
		function logoViewModel(transport: Transport) {
			return {
				animationsEnabled: false,
				card: {
					album: mockAlbum(),
					kind: 'album',
				},
				logoColorCheckService,
				onDismiss: jasmine.createSpy('onDismiss'),
				playbackStore: {
					setArtistLogoUrl: jasmine.createSpy('setArtistLogoUrl'),
				} as unknown as PlaybackStore,
				transport,
			};
		}

		function labelValues(component: CardContextMenu): Array<string> {
			return elementTypeFind(
				component.renderer.getComponentRootElements(component, true),
				IRenderedElementViewClass.Label,
			).map((label) => label.getAttribute('value') as string);
		}

		valdiIt('renders a peeked logo on the first render, with no fetch', async (driver) => {
			const getArtistLogoUrl = jasmine
				.createSpy('getArtistLogoUrl')
				.and.returnValue(Promise.resolve(null));
			const component = driver.renderComponent(
				CardContextMenu,
				logoViewModel(
					mockTransport({
						getArtistLogoUrl,
						peekArtistLogoUrl: () => 'file:///cache/artist_logo_abc',
					}),
				),
				undefined,
			);

			const sources = elementTypeFind(
				component.renderer.getComponentRootElements(component, true),
				IRenderedElementViewClass.Image,
			).map((image) => image.getAttribute('src') as string);

			expect(sources.some((src) => src.includes('c=artist_logo&id=artist-1'))).toBe(true);
			expect(labelValues(component)).not.toContain('Artist One');
			expect(getArtistLogoUrl).not.toHaveBeenCalled();
		});

		valdiIt('holds the artist name back until the lookup settles', async (driver) => {
			let resolveLogo!: (logoUrl: string | null) => void;
			const component = driver.renderComponent(
				CardContextMenu,
				logoViewModel(
					mockTransport({
						getArtistLogoUrl: () =>
							new Promise<string | null>((resolve) => {
								resolveLogo = resolve;
							}),
					}),
				),
				undefined,
			);

			expect(labelValues(component)).not.toContain('Artist One');

			resolveLogo(null);
			await flush();

			expect(labelValues(component)).toContain('Artist One');
		});

		valdiIt(
			'tints a black album artist logo white as soon as its color is checked',
			async (driver) => {
				const logoColorCheck = makeDeferredLogoColorCheckService();
				const component = driver.renderComponent(
					CardContextMenu,
					{
						...logoViewModel(
							mockTransport({
								peekArtistLogoUrl: () => 'file:///cache/artist_logo_abc',
							}),
						),
						logoColorCheckService: logoColorCheck.service,
					},
					undefined,
				);
				await flush();

				logoColorCheck.resolveColor('black');
				await flush();

				expect(logoTint(component)).toBe(theme.colors.pureWhite);
			},
		);

		valdiIt(
			'tints a black artist card logo white as soon as its color is checked',
			async (driver) => {
				const logoColorCheck = makeDeferredLogoColorCheckService();
				const component = driver.renderComponent(
					CardContextMenu,
					{
						...logoViewModel(mockTransport()),
						card: {
							artist: {
								id: 'artist-1',
								logoUrl: 'https://example.com/artist-one.png',
								name: 'Artist One',
							},
							kind: 'artist',
						},
						logoColorCheckService: logoColorCheck.service,
					},
					undefined,
				);
				await flush();

				logoColorCheck.resolveColor('black');
				await flush();

				expect(logoTint(component)).toBe(theme.colors.pureWhite);
			},
		);
	});
});

function logoTint(component: CardContextMenu): unknown {
	return elementTypeFind(
		component.renderer.getComponentRootElements(component, true),
		IRenderedElementViewClass.Image,
	)
		.find((image) => String(image.getAttribute('src')).includes('c=artist_logo'))
		?.getAttribute('tint');
}

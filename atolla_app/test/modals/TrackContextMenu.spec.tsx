import 'jasmine/src/jasmine';
import { theme } from 'atolla_app/src/theme';
import { TrackContextMenu } from 'atolla_app/src/ui/modals/TrackContextMenu';
import type { Artist } from 'atolla_core/src/models/Artist';
import { elementTypeFind } from 'foundation/test/util/elementTypeFind';
import { IRenderedElementViewClass } from 'valdi_test/test/IRenderedElementViewClass';
import { valdiIt } from 'valdi_test/test/JSXTestUtils';
import {
	makeDeferredLogoColorCheckService,
	makeTestLogoColorCheckService,
} from '../util/logoColorCheck';
import { touchEvent } from '../util/testEvents';

const track = {
	albumImageUrl: 'https://example.com/album.jpg',
	albumName: 'The Album',
	artistId: 'artist-1',
	artistName: 'The Artist',
	duration: 180,
	id: 'track-1',
	name: 'The Track',
};

const collaborationTrack = {
	...track,
	artistIds: [
		'artist-1',
		'artist-2',
	],
	artistNames: [
		'The Artist',
		'Second Artist',
	],
};

function createViewModel(overrides = {}) {
	const callOrder: Array<string> = [];
	const queuedPlaylistIds: Array<Array<string | null> | undefined> = [];
	const playbackStore = {
		addToQueue: (tracks: Array<typeof track>, playlistIds?: Array<string | null>) => {
			callOrder.push(`addToQueue:${tracks[0]?.id ?? 'unknown'}`);
			queuedPlaylistIds.push(playlistIds);
		},
		addToUpNext: (tracks: Array<typeof track>, playlistIds?: Array<string | null>) => {
			callOrder.push(`addToUpNext:${tracks[0]?.id ?? 'unknown'}`);
			queuedPlaylistIds.push(playlistIds);
		},
		playNext: (tracks: Array<typeof track>, playlistIds?: Array<string | null>) => {
			callOrder.push(`playNext:${tracks[0]?.id ?? 'unknown'}`);
			queuedPlaylistIds.push(playlistIds);
		},
		playTracks: (
			tracks: Array<typeof track>,
			startIndex: number,
			playlistIds?: Array<string | null>,
		) => {
			callOrder.push(`playTracks:${tracks.map((t) => t.id).join(',')}:${startIndex}`);
			queuedPlaylistIds.push(playlistIds);
		},
	};

	const toasts: Array<string> = [];
	const viewModel = {
		animationsEnabled: false,
		logoColorCheckService: makeTestLogoColorCheckService(),
		onDismiss: () => {
			callOrder.push('dismiss');
		},
		onLyrics: () => {
			callOrder.push('lyrics');
		},
		playbackStore,
		toastService: {
			show: (toast: { message: string; variant: string }) => {
				toasts.push(`${toast.variant}:${toast.message}`);
			},
		},
		track,
		transport: {
			getArtistLogoUrl: () => Promise.resolve(null),
			peekArtistLogoUrl: () => undefined,
		},
		...overrides,
	};

	return {
		callOrder,
		queuedPlaylistIds,
		toasts,
		viewModel,
	};
}

function labelValue(component: TrackContextMenu, accessibilityLabel: string): unknown {
	return elementTypeFind(
		component.renderer.getComponentRootElements(component, true),
		IRenderedElementViewClass.Label,
	)
		.find((label) => label.getAttribute('accessibilityLabel') === accessibilityLabel)
		?.getAttribute('value');
}

function tapAction(component: TrackContextMenu, accessibilityLabel: string): void {
	const views = elementTypeFind(
		component.renderer.getComponentRootElements(component, true),
		IRenderedElementViewClass.View,
	);
	views
		.find((view) => view.getAttribute('accessibilityLabel') === accessibilityLabel)
		?.getAttribute('onTap')?.(touchEvent);
}

function logoTints(component: TrackContextMenu): Array<unknown> {
	return elementTypeFind(
		component.renderer.getComponentRootElements(component, true),
		IRenderedElementViewClass.Image,
	)
		.filter((image) => String(image.getAttribute('src')).includes('c=artist_logo'))
		.map((image) => image.getAttribute('tint'));
}

// drains the microtask queue so the fire-and-forget mix fetch settles
async function flush(): Promise<void> {
	for (let i = 0; i < 5; i++) {
		await Promise.resolve();
	}
}

describe('TrackContextMenu', () => {
	valdiIt('adds track to queue, toasts and dismisses', async (driver) => {
		const { callOrder, toasts, viewModel } = createViewModel();
		const component = driver.renderComponent(TrackContextMenu, viewModel, undefined);

		const views = elementTypeFind(
			component.renderer.getComponentRootElements(component, true),
			IRenderedElementViewClass.View,
		);
		const addToQueueAction = views.find(
			(view) => view.getAttribute('accessibilityLabel') === 'track-context-add-to-queue',
		);

		addToQueueAction?.getAttribute('onTap')?.(touchEvent);

		expect(callOrder).toEqual([
			'addToQueue:track-1',
			'dismiss',
		]);
		expect(toasts).toEqual([
			'success:added to queue',
		]);
	});

	valdiIt('queues track to play next, toasts and dismisses', async (driver) => {
		const { callOrder, toasts, viewModel } = createViewModel();
		const component = driver.renderComponent(TrackContextMenu, viewModel, undefined);

		const views = elementTypeFind(
			component.renderer.getComponentRootElements(component, true),
			IRenderedElementViewClass.View,
		);
		const playNextAction = views.find(
			(view) => view.getAttribute('accessibilityLabel') === 'track-context-play-next',
		);

		playNextAction?.getAttribute('onTap')?.(touchEvent);

		expect(callOrder).toEqual([
			'playNext:track-1',
			'dismiss',
		]);
		expect(toasts).toEqual([
			'success:playing next',
		]);
	});

	valdiIt('adds track to up next, toasts and dismisses', async (driver) => {
		const { callOrder, toasts, viewModel } = createViewModel();
		const component = driver.renderComponent(TrackContextMenu, viewModel, undefined);

		const views = elementTypeFind(
			component.renderer.getComponentRootElements(component, true),
			IRenderedElementViewClass.View,
		);
		const addToUpNextAction = views.find(
			(view) => view.getAttribute('accessibilityLabel') === 'track-context-add-to-up-next',
		);

		addToUpNextAction?.getAttribute('onTap')?.(touchEvent);

		expect(callOrder).toEqual([
			'addToUpNext:track-1',
			'dismiss',
		]);
		expect(toasts).toEqual([
			'success:added to up next',
		]);
	});

	valdiIt('queues the track with the playlist the menu was opened from', async (driver) => {
		const { queuedPlaylistIds, viewModel } = createViewModel({
			playlistId: 'playlist-1',
		});
		const component = driver.renderComponent(TrackContextMenu, viewModel, undefined);

		tapAction(component, 'track-context-play-next');
		tapAction(component, 'track-context-add-to-queue');
		tapAction(component, 'track-context-add-to-up-next');

		expect(queuedPlaylistIds).toEqual([
			[
				'playlist-1',
			],
			[
				'playlist-1',
			],
			[
				'playlist-1',
			],
		]);
	});

	valdiIt('queues the track with no playlist when opened from elsewhere', async (driver) => {
		const { queuedPlaylistIds, viewModel } = createViewModel();
		const component = driver.renderComponent(TrackContextMenu, viewModel, undefined);

		tapAction(component, 'track-context-play-next');
		tapAction(component, 'track-context-add-to-queue');
		tapAction(component, 'track-context-add-to-up-next');

		expect(queuedPlaylistIds).toEqual([
			[
				null,
			],
			[
				null,
			],
			[
				null,
			],
		]);
	});

	valdiIt('plays an instant mix with no playlist', async (driver) => {
		const { queuedPlaylistIds, viewModel } = createViewModel({
			playlistId: 'playlist-1',
			transport: {
				getArtistLogoUrl: () => Promise.resolve(null),
				getInstantMix: () =>
					Promise.resolve([
						{
							...track,
							id: 'mix-1',
						},
					]),
				peekArtistLogoUrl: () => undefined,
			},
		});
		const component = driver.renderComponent(TrackContextMenu, viewModel, undefined);

		tapAction(component, 'track-context-instant-mix');
		await flush();

		expect(queuedPlaylistIds).toEqual([
			undefined,
		]);
	});

	valdiIt('opens the artist and dismisses when the artist logo is tapped', async (driver) => {
		const artistTaps: Array<Artist> = [];
		const { callOrder, toasts, viewModel } = createViewModel({
			onArtistTap: (artist: Artist) => {
				artistTaps.push(artist);
			},
		});
		const component = driver.renderComponent(TrackContextMenu, viewModel, undefined);

		const views = elementTypeFind(
			component.renderer.getComponentRootElements(component, true),
			IRenderedElementViewClass.View,
		);
		const artistLogo = views.find(
			(view) => view.getAttribute('accessibilityLabel') === 'track-context-artist-logo',
		);

		artistLogo?.getAttribute('onTap')?.(touchEvent);

		expect(artistTaps).toEqual([
			{
				id: 'artist-1',
				name: 'The Artist',
			},
		]);
		expect(callOrder).toEqual([
			'dismiss',
		]);
		expect(toasts).toEqual([]);
	});

	valdiIt('opens the album and dismisses when the album row is tapped', async (driver) => {
		const albumTaps: Array<string> = [];
		const { callOrder, toasts, viewModel } = createViewModel({
			onAlbumTap: () => {
				albumTaps.push('album');
			},
		});
		const component = driver.renderComponent(TrackContextMenu, viewModel, undefined);

		const views = elementTypeFind(
			component.renderer.getComponentRootElements(component, true),
			IRenderedElementViewClass.View,
		);
		const albumRow = views.find(
			(view) => view.getAttribute('accessibilityLabel') === 'track-row-swipe-region-track-1-0',
		);

		albumRow?.getAttribute('onTap')?.(touchEvent);

		expect(albumTaps).toEqual([
			'album',
		]);
		expect(callOrder).toEqual([
			'dismiss',
		]);
		expect(toasts).toEqual([]);
	});

	valdiIt('plays an instant mix seeded from the track and dismisses', async (driver) => {
		const mix = [
			{
				...track,
				id: 'mix-1',
			},
			{
				...track,
				id: 'mix-2',
			},
		];
		const seeds: Array<unknown> = [];
		const { callOrder, toasts, viewModel } = createViewModel({
			transport: {
				getArtistLogoUrl: () => Promise.resolve(null),
				getInstantMix: (seed: unknown) => {
					seeds.push(seed);
					return Promise.resolve(mix);
				},
				peekArtistLogoUrl: () => undefined,
			},
		});
		const component = driver.renderComponent(TrackContextMenu, viewModel, undefined);

		const views = elementTypeFind(
			component.renderer.getComponentRootElements(component, true),
			IRenderedElementViewClass.View,
		);
		const instantMixAction = views.find(
			(view) => view.getAttribute('accessibilityLabel') === 'track-context-instant-mix',
		);

		instantMixAction?.getAttribute('onTap')?.(touchEvent);
		await flush();

		expect(seeds).toEqual([
			{
				id: 'track-1',
				kind: 'track',
			},
		]);
		expect(callOrder).toEqual([
			'dismiss',
			'playTracks:mix-1,mix-2:0',
		]);
		expect(toasts).toEqual([]);
	});

	valdiIt('toasts an error when the instant mix comes back empty', async (driver) => {
		const { callOrder, toasts, viewModel } = createViewModel({
			transport: {
				getArtistLogoUrl: () => Promise.resolve(null),
				getInstantMix: () => Promise.resolve([]),
				peekArtistLogoUrl: () => undefined,
			},
		});
		const component = driver.renderComponent(TrackContextMenu, viewModel, undefined);

		const views = elementTypeFind(
			component.renderer.getComponentRootElements(component, true),
			IRenderedElementViewClass.View,
		);
		const instantMixAction = views.find(
			(view) => view.getAttribute('accessibilityLabel') === 'track-context-instant-mix',
		);

		instantMixAction?.getAttribute('onTap')?.(touchEvent);
		await flush();

		expect(callOrder).toEqual([
			'dismiss',
		]);
		expect(toasts).toEqual([
			'error:instant mix failed',
		]);
	});

	valdiIt('toasts an error when the instant mix fetch rejects', async (driver) => {
		const { toasts, viewModel } = createViewModel({
			transport: {
				getArtistLogoUrl: () => Promise.resolve(null),
				getInstantMix: () => Promise.reject(new Error('boom')),
				peekArtistLogoUrl: () => undefined,
			},
		});
		const component = driver.renderComponent(TrackContextMenu, viewModel, undefined);

		const views = elementTypeFind(
			component.renderer.getComponentRootElements(component, true),
			IRenderedElementViewClass.View,
		);
		const instantMixAction = views.find(
			(view) => view.getAttribute('accessibilityLabel') === 'track-context-instant-mix',
		);

		instantMixAction?.getAttribute('onTap')?.(touchEvent);
		await flush();

		expect(toasts).toEqual([
			'error:instant mix failed',
		]);
	});

	valdiIt('dismisses without toast when backdrop is tapped', async (driver) => {
		const { callOrder, toasts, viewModel } = createViewModel();
		const component = driver.renderComponent(TrackContextMenu, viewModel, undefined);

		const backdrop = component.renderer
			.getComponentRootElements(component, true)
			.find((element) => element.getAttribute('accessibilityLabel') === 'track-context-backdrop');

		backdrop?.getAttribute('onTap')?.(touchEvent);

		expect(callOrder).toEqual([
			'dismiss',
		]);
		expect(toasts).toEqual([]);
	});

	valdiIt('opens lyrics from the lyrics row', async (driver) => {
		const { callOrder, viewModel } = createViewModel();
		const component = driver.renderComponent(TrackContextMenu, viewModel, undefined);

		elementTypeFind(
			component.renderer.getComponentRootElements(component, true),
			IRenderedElementViewClass.View,
		)
			.find((view) => view.getAttribute('accessibilityLabel') === 'track-context-lyrics')
			?.getAttribute('onTap')?.(touchEvent);

		expect(callOrder).toEqual([
			'lyrics',
		]);
	});

	valdiIt(
		'toasts instead of opening lyrics for a track the server has no lyrics for',
		async (driver) => {
			const { callOrder, toasts, viewModel } = createViewModel({
				track: {
					...track,
					hasLyrics: false,
				},
			});
			const component = driver.renderComponent(TrackContextMenu, viewModel, undefined);

			elementTypeFind(
				component.renderer.getComponentRootElements(component, true),
				IRenderedElementViewClass.View,
			)
				.find((view) => view.getAttribute('accessibilityLabel') === 'track-context-lyrics')
				?.getAttribute('onTap')?.(touchEvent);

			expect(toasts).toEqual([
				'error:no lyrics for this track',
			]);
			expect(callOrder).toEqual([]);
		},
	);

	valdiIt('renders a peeked artist logo on the first render, with no fetch', async (driver) => {
		let logoFetches = 0;
		const { viewModel } = createViewModel({
			transport: {
				getArtistLogoUrl: () => {
					logoFetches += 1;
					return Promise.resolve(null);
				},
				peekArtistLogoUrl: () => 'file:///cache/artist_logo_abc',
			},
		});
		const component = driver.renderComponent(TrackContextMenu, viewModel, undefined);

		const sources = elementTypeFind(
			component.renderer.getComponentRootElements(component, true),
			IRenderedElementViewClass.Image,
		).map((image) => image.getAttribute('src') as string);

		expect(sources.some((src) => src.includes('c=artist_logo&id=artist-1'))).toBe(true);
		expect(logoFetches).toBe(0);
	});

	valdiIt('addresses the preview artwork by album id', async (driver) => {
		const { viewModel } = createViewModel({
			track: {
				...track,
				albumId: 'album-1',
			},
		});
		const component = driver.renderComponent(TrackContextMenu, viewModel, undefined);

		const sources = elementTypeFind(
			component.renderer.getComponentRootElements(component, true),
			IRenderedElementViewClass.Image,
		).map((image) => image.getAttribute('src'));

		expect(
			sources.some(
				(src) => typeof src === 'string' && src.includes('c=album_art_thumb&id=album-1'),
			),
		).toBe(true);
	});

	valdiIt('holds the artist name back until the logo lookup settles', async (driver) => {
		let resolveLogo!: (logoUrl: string | null) => void;
		const { viewModel } = createViewModel({
			transport: {
				getArtistLogoUrl: () =>
					new Promise<string | null>((resolve) => {
						resolveLogo = resolve;
					}),
				peekArtistLogoUrl: () => undefined,
			},
		});
		const component = driver.renderComponent(TrackContextMenu, viewModel, undefined);

		const fallbackText = (): string | undefined =>
			elementTypeFind(
				component.renderer.getComponentRootElements(component, true),
				IRenderedElementViewClass.Label,
			)
				.find(
					(label) => label.getAttribute('accessibilityLabel') === 'track-context-artist-logo-text',
				)
				?.getAttribute('value') as string | undefined;

		expect(fallbackText()).toBeUndefined();

		resolveLogo(null);
		await flush();

		expect(fallbackText()).toBe('The Artist');
	});

	valdiIt('keeps the lyrics row tappable when availability is unknown', async (driver) => {
		const { callOrder, viewModel } = createViewModel({
			track: {
				...track,
				hasLyrics: undefined,
			},
		});
		const component = driver.renderComponent(TrackContextMenu, viewModel, undefined);

		elementTypeFind(
			component.renderer.getComponentRootElements(component, true),
			IRenderedElementViewClass.View,
		)
			.find((view) => view.getAttribute('accessibilityLabel') === 'track-context-lyrics')
			?.getAttribute('onTap')?.(touchEvent);

		expect(callOrder).toEqual([
			'lyrics',
		]);
	});

	valdiIt('shows each artist of a collaboration with its own logo', async (driver) => {
		const { viewModel } = createViewModel({
			track: collaborationTrack,
			transport: {
				getArtistLogoUrl: () => Promise.resolve(null),
				peekArtistLogoUrl: (artistId: string) => `file:///cache/artist_logo_${artistId}`,
			},
		});
		const component = driver.renderComponent(TrackContextMenu, viewModel, undefined);

		const sources = elementTypeFind(
			component.renderer.getComponentRootElements(component, true),
			IRenderedElementViewClass.Image,
		).map((image) => String(image.getAttribute('src')));

		expect(sources.some((src) => src.includes('c=artist_logo&id=artist-1'))).toBe(true);
		expect(sources.some((src) => src.includes('c=artist_logo&id=artist-2'))).toBe(true);
	});

	valdiIt('tints a black artist logo white as soon as its color is checked', async (driver) => {
		const logoColorCheck = makeDeferredLogoColorCheckService();
		const { viewModel } = createViewModel({
			logoColorCheckService: logoColorCheck.service,
			transport: {
				getArtistLogoUrl: () => Promise.resolve(null),
				peekArtistLogoUrl: (artistId: string) => `file:///cache/artist_logo_${artistId}`,
			},
		});
		const component = driver.renderComponent(TrackContextMenu, viewModel, undefined);
		await flush();

		logoColorCheck.resolveColor('black');
		await flush();

		expect(logoTints(component)).toEqual([
			theme.colors.pureWhite,
		]);
	});

	valdiIt('tints each artist of a collaboration by its own logo color', async (driver) => {
		const logoColorCheckService = makeTestLogoColorCheckService({
			'artist-1': 'black',
			'artist-2': 'white',
		});
		await logoColorCheckService.check('artist-1');
		await logoColorCheckService.check('artist-2');
		const { viewModel } = createViewModel({
			logoColorCheckService,
			track: collaborationTrack,
			transport: {
				getArtistLogoUrl: () => Promise.resolve(null),
				peekArtistLogoUrl: (artistId: string) => `file:///cache/artist_logo_${artistId}`,
			},
		});

		const component = driver.renderComponent(TrackContextMenu, viewModel, undefined);

		expect(logoTints(component)).toEqual([
			theme.colors.pureWhite,
			undefined,
		]);
	});

	valdiIt('opens the tapped artist of a collaboration and dismisses', async (driver) => {
		const artistTaps: Array<Artist> = [];
		const { callOrder, viewModel } = createViewModel({
			onArtistTap: (artist: Artist) => {
				artistTaps.push(artist);
			},
			track: collaborationTrack,
		});
		const component = driver.renderComponent(TrackContextMenu, viewModel, undefined);

		tapAction(component, 'track-context-artist-logo-2');

		expect(artistTaps).toEqual([
			{
				id: 'artist-2',
				name: 'Second Artist',
			},
		]);
		expect(callOrder).toEqual([
			'dismiss',
		]);
	});

	valdiIt('holds each artist name back until that artist logo lookup settles', async (driver) => {
		const logoLookups = new Map<string, (logoUrl: string | null) => void>();
		const { viewModel } = createViewModel({
			track: collaborationTrack,
			transport: {
				getArtistLogoUrl: (artistId: string) =>
					new Promise<string | null>((resolve) => {
						logoLookups.set(artistId, resolve);
					}),
				peekArtistLogoUrl: () => undefined,
			},
		});
		const component = driver.renderComponent(TrackContextMenu, viewModel, undefined);

		logoLookups.get('artist-2')?.(null);
		await flush();

		expect(labelValue(component, 'track-context-artist-logo-text')).toBeUndefined();
		expect(labelValue(component, 'track-context-artist-logo-2-text')).toBe('Second Artist');
	});

	valdiIt('only dismisses when the tapped artist has no id', async (driver) => {
		const artistTaps: Array<Artist> = [];
		const { callOrder, viewModel } = createViewModel({
			onArtistTap: (artist: Artist) => {
				artistTaps.push(artist);
			},
			track: {
				...track,
				artistId: undefined,
			},
		});
		const component = driver.renderComponent(TrackContextMenu, viewModel, undefined);

		tapAction(component, 'track-context-artist-logo');

		expect(artistTaps).toEqual([]);
		expect(callOrder).toEqual([
			'dismiss',
		]);
	});

	valdiIt('names every artist of a collaboration under the track', async (driver) => {
		const { viewModel } = createViewModel({
			track: collaborationTrack,
		});
		const component = driver.renderComponent(TrackContextMenu, viewModel, undefined);

		const values = elementTypeFind(
			component.renderer.getComponentRootElements(component, true),
			IRenderedElementViewClass.Label,
		).map((label) => label.getAttribute('value'));

		expect(values).toContain('The Artist & Second Artist');
	});
});

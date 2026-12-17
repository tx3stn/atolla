import 'jasmine/src/jasmine';
import res from 'atolla_app/res';
import type { Palette } from 'atolla_app/src/models/Color';
import {
	DEFAULT_PLAYER_GROUP,
	type Player,
	PlayerStates,
	PlayerTiers,
} from 'atolla_app/src/models/Player';
import Strings from 'atolla_app/src/Strings';
import { theme } from 'atolla_app/src/theme';
import {
	type NowPlaying,
	PlayerGroupCard,
	type PlayerGroupCardViewModel,
} from 'atolla_app/src/ui/components/PlayerGroupCard';
import { componentGetElements } from 'foundation/test/util/componentGetElements';
import { elementTypeFind } from 'foundation/test/util/elementTypeFind';
import type { IRenderedElement } from 'valdi_core/src/IRenderedElement';
import { IRenderedElementViewClass } from 'valdi_test/test/IRenderedElementViewClass';
import type { IComponentTestDriver } from 'valdi_test/test/JSXTestUtils';
import { valdiIt } from 'valdi_test/test/JSXTestUtils';
import { dragEvent, touchEvent } from '../util/testEvents';

const PALETTE: Palette = {
	accent: {
		hex: '#e0b23a',
	},
	muted_on_surface: {
		hex: '#c9b27f',
	},
	on_surface: {
		hex: '#f4ecd8',
	},
	surface: {
		hex: '#2a2317',
	},
};

const NOW_PLAYING: NowPlaying = {
	artistName: 'Converge',
	artworkSource: 'atolla-cache://image?c=album_art&id=album-1',
	blurredArtworkSource: 'atolla-cache://image?c=album_art_blurred&id=album-1',
	palette: PALETTE,
	trackName: 'Dark Horse',
};

describe('PlayerGroupCard', () => {
	valdiIt('shows the track and its artist while something plays', async (driver) => {
		const component = render(driver, {
			nowPlaying: NOW_PLAYING,
			source: makePlayer('kitchen'),
		});

		expect(labelValues(component)).toContain('Dark Horse');
		expect(labelValues(component)).toContain('Converge');
	});

	valdiIt('lets a long track name run onto a second line', async (driver) => {
		const component = render(driver, {
			nowPlaying: NOW_PLAYING,
			source: makePlayer('kitchen'),
		});

		expect(labelWithValue(component, 'Dark Horse')?.getAttribute('numberOfLines')).toBe(2);
	});

	valdiIt('shows the artwork in place of the icon while something plays', async (driver) => {
		const component = render(driver, {
			nowPlaying: NOW_PLAYING,
			source: makePlayer('kitchen'),
		});

		expect(imageSources(component)).toContain(NOW_PLAYING.artworkSource);
		expect(imageSources(component)).not.toContain(res.players);
	});

	valdiIt('shows the icon while nothing plays', async (driver) => {
		const component = render(driver, {
			source: makePlayer('kitchen'),
		});

		expect(imageSources(component)).toContain(res.players);
	});

	valdiIt('tints the icon with the accent while nothing plays', async (driver) => {
		const component = render(driver, {
			source: makePlayer('kitchen'),
		});

		const icon = elementTypeFind(
			componentGetElements(component),
			IRenderedElementViewClass.Image,
		).find((image) => image.getAttribute('src') === res.players);
		expect(icon?.getAttribute('tint')).toBe(theme.colors.active);
	});

	valdiIt("names the source in the palette's text colour", async (driver) => {
		const component = render(driver, {
			nowPlaying: NOW_PLAYING,
			source: makePlayer('kitchen'),
		});

		expect(labelWithValue(component, 'Kitchen')?.getAttribute('color')).toBe(
			PALETTE.on_surface.hex,
		);
	});

	valdiIt('forwards a long press anywhere on the card', async (driver) => {
		let pressed = 0;
		const component = render(driver, {
			onLongPress: () => {
				pressed += 1;
			},
			source: makePlayer('kitchen'),
		});

		elementById(component, 'players-group')?.getAttribute('onLongPress')?.(touchEvent);

		expect(pressed).toBe(1);
	});

	valdiIt('listens for no long press when nothing wants one', async (driver) => {
		const component = render(driver, {
			source: makePlayer('kitchen'),
		});

		expect(elementById(component, 'players-group')?.getAttribute('onLongPress')).toBe(undefined);
	});

	valdiIt('cannot swipe the source away when nothing forgets it', async (driver) => {
		const component = render(driver, {
			onForget: undefined,
			source: makePlayer('kitchen'),
		});

		expect(elementById(component, 'player-kitchen-swipe')?.getAttribute('onDrag')).toBe(undefined);
	});

	valdiIt("leads with the source's name and status", async (driver) => {
		const component = render(driver, {
			source: makePlayer('kitchen', {
				state: PlayerStates.playing,
			}),
		});

		expect(labelValues(component)).toContain('Kitchen');
		expect(labelValues(component)).toContain(Strings.playersStatusPlaying());
	});

	valdiIt('lists the followers under the source, in order', async (driver) => {
		const component = render(driver, {
			followers: [
				makePlayer('study'),
				makePlayer('lounge'),
			],
			source: makePlayer('kitchen'),
		});

		const ids = accessibilityIds(component);
		expect(ids.indexOf('player-kitchen')).toBeLessThan(ids.indexOf('player-study'));
		expect(ids.indexOf('player-study')).toBeLessThan(ids.indexOf('player-lounge'));
	});

	valdiIt('switches the source through onToggle', async (driver) => {
		const toggled: Array<
			[
				string,
				boolean,
			]
		> = [];
		const component = render(driver, {
			onToggle: (player, enabled) => {
				toggled.push([
					player.id,
					enabled,
				]);
			},
			source: makePlayer('kitchen'),
		});

		elementById(component, 'player-kitchen-toggle')?.getAttribute('onTap')?.(touchEvent);

		expect(toggled).toEqual([
			[
				'kitchen',
				false,
			],
		]);
	});

	valdiIt('switches a follower through onToggle', async (driver) => {
		const toggled: Array<
			[
				string,
				boolean,
			]
		> = [];
		const component = render(driver, {
			followers: [
				makePlayer('study'),
			],
			onToggle: (player, enabled) => {
				toggled.push([
					player.id,
					enabled,
				]);
			},
			source: makePlayer('kitchen'),
		});

		elementById(component, 'player-study-toggle')?.getAttribute('onTap')?.(touchEvent);

		expect(toggled).toEqual([
			[
				'study',
				false,
			],
		]);
	});

	valdiIt('asks to forget the source once it is swiped away', async (driver) => {
		const forgotten: Array<string> = [];
		const component = render(driver, {
			onForget: (player) => {
				forgotten.push(player.id);
			},
			source: makePlayer('kitchen'),
		});

		swipeAway(component, 'player-kitchen-swipe');

		expect(forgotten).toEqual([
			'kitchen',
		]);
	});

	valdiIt('asks to forget a follower once it is swiped away', async (driver) => {
		const forgotten: Array<string> = [];
		const component = render(driver, {
			followers: [
				makePlayer('study'),
			],
			onForget: (player) => {
				forgotten.push(player.id);
			},
			source: makePlayer('kitchen'),
		});

		swipeAway(component, 'player-study-swipe');

		expect(forgotten).toEqual([
			'study',
		]);
	});

	valdiIt('offers pairing again when a source that is not paired is tapped', async (driver) => {
		const offered: Array<string> = [];
		const component = render(driver, {
			onPairAgain: (player) => {
				offered.push(player.id);
			},
			source: makePlayer('kitchen', {
				paired: false,
			}),
		});

		elementById(component, 'player-kitchen')?.getAttribute('onTap')?.(touchEvent);

		expect(offered).toEqual([
			'kitchen',
		]);
	});

	valdiIt('does nothing on a tap while the source is paired', async (driver) => {
		const component = render(driver, {
			source: makePlayer('kitchen'),
		});

		expect(elementById(component, 'player-kitchen')?.getAttribute('onTap')).toBe(undefined);
	});
});

type RenderedComponent = Parameters<typeof componentGetElements>[0];

function accessibilityIds(component: RenderedComponent): Array<string> {
	return elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View)
		.map((view) => view.getAttribute('accessibilityId'))
		.filter((id): id is string => typeof id === 'string');
}

function elementById(component: RenderedComponent, id: string): IRenderedElement | undefined {
	return elementTypeFind(componentGetElements(component), IRenderedElementViewClass.View).find(
		(element) => element.getAttribute('accessibilityId') === id,
	);
}

function imageSources(component: RenderedComponent): Array<unknown> {
	return elementTypeFind(componentGetElements(component), IRenderedElementViewClass.Image).map(
		(image) => image.getAttribute('src'),
	);
}

function labelValues(component: RenderedComponent): Array<unknown> {
	return elementTypeFind(componentGetElements(component), IRenderedElementViewClass.Label).map(
		(label) => label.getAttribute('value'),
	);
}

function labelWithValue(component: RenderedComponent, value: string): IRenderedElement | undefined {
	return elementTypeFind(componentGetElements(component), IRenderedElementViewClass.Label).find(
		(label) => label.getAttribute('value') === value,
	);
}

function makePlayer(id: string, overrides: Partial<Player> = {}): Player {
	return {
		assigned: null,
		baseUrl: 'http://192.168.1.42:45889',
		driver: null,
		enabled: true,
		group: DEFAULT_PLAYER_GROUP,
		icon: null,
		id,
		isThisDevice: false,
		name: id.charAt(0).toUpperCase() + id.slice(1),
		paired: true,
		reachable: true,
		source: null,
		state: PlayerStates.idle,
		tier: PlayerTiers.tight,
		...overrides,
	};
}

function swipeAway(component: RenderedComponent, id: string): void {
	const region = elementById(component, id);
	region?.getAttribute('onDrag')?.(
		dragEvent({
			deltaX: -70,
			deltaY: 0,
			state: 1,
			velocityX: -100,
		}),
	);
	region?.getAttribute('onDrag')?.(
		dragEvent({
			deltaX: -70,
			deltaY: 0,
			state: 2,
			velocityX: -100,
		}),
	);
}

function render(
	driver: IComponentTestDriver,
	overrides: Partial<PlayerGroupCardViewModel> & Pick<PlayerGroupCardViewModel, 'source'>,
) {
	return driver.renderComponent(
		PlayerGroupCard,
		{
			accessibilityId: 'players-group',
			followers: [],
			nowPlaying: null,
			onForget: () => {},
			onPairAgain: () => {},
			onToggle: () => {},
			...overrides,
		},
		undefined,
	);
}

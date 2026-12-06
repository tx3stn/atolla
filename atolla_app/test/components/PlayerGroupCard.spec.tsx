import 'jasmine/src/jasmine';
import {
	DEFAULT_PLAYER_GROUP,
	type Player,
	PlayerStates,
	PlayerTiers,
} from 'atolla_app/src/models/Player';
import Strings from 'atolla_app/src/Strings';
import {
	PlayerGroupCard,
	type PlayerGroupCardViewModel,
} from 'atolla_app/src/ui/components/PlayerGroupCard';
import { componentGetElements } from 'foundation/test/util/componentGetElements';
import { elementTypeFind } from 'foundation/test/util/elementTypeFind';
import type { IRenderedElement } from 'valdi_core/src/IRenderedElement';
import { IRenderedElementViewClass } from 'valdi_test/test/IRenderedElementViewClass';
import type { IComponentTestDriver } from 'valdi_test/test/JSXTestUtils';
import { valdiIt } from 'valdi_test/test/JSXTestUtils';
import { touchEvent } from '../util/testEvents';

describe('PlayerGroupCard', () => {
	valdiIt("leads with the source's name and status", async (driver) => {
		const component = render(driver, {
			source: makePlayer('kitchen', { state: PlayerStates.playing }),
		});

		expect(labelValues(component)).toContain('Kitchen');
		expect(labelValues(component)).toContain(Strings.playersStatusPlaying());
	});

	valdiIt('lists the followers under the source, in order', async (driver) => {
		const component = render(driver, {
			followers: [makePlayer('study'), makePlayer('lounge')],
			source: makePlayer('kitchen'),
		});

		const ids = accessibilityIds(component);
		expect(ids.indexOf('player-kitchen')).toBeLessThan(ids.indexOf('player-study'));
		expect(ids.indexOf('player-study')).toBeLessThan(ids.indexOf('player-lounge'));
	});

	valdiIt('switches the source through onToggle', async (driver) => {
		const toggled: Array<[string, boolean]> = [];
		const component = render(driver, {
			onToggle: (player, enabled) => {
				toggled.push([player.id, enabled]);
			},
			source: makePlayer('kitchen'),
		});

		elementById(component, 'player-kitchen-toggle')?.getAttribute('onTap')?.(touchEvent);

		expect(toggled).toEqual([['kitchen', false]]);
	});

	valdiIt('switches a follower through onToggle', async (driver) => {
		const toggled: Array<[string, boolean]> = [];
		const component = render(driver, {
			followers: [makePlayer('study')],
			onToggle: (player, enabled) => {
				toggled.push([player.id, enabled]);
			},
			source: makePlayer('kitchen'),
		});

		elementById(component, 'player-study-toggle')?.getAttribute('onTap')?.(touchEvent);

		expect(toggled).toEqual([['study', false]]);
	});

	valdiIt('forwards a long press on the source', async (driver) => {
		const pressed: Array<string> = [];
		const component = render(driver, {
			onLongPress: (player) => {
				pressed.push(player.id);
			},
			source: makePlayer('kitchen'),
		});

		elementById(component, 'player-kitchen')?.getAttribute('onLongPress')?.(touchEvent);

		expect(pressed).toEqual(['kitchen']);
	});

	valdiIt('forwards a long press on a follower', async (driver) => {
		const pressed: Array<string> = [];
		const component = render(driver, {
			followers: [makePlayer('study')],
			onLongPress: (player) => {
				pressed.push(player.id);
			},
			source: makePlayer('kitchen'),
		});

		elementById(component, 'player-study')?.getAttribute('onLongPress')?.(touchEvent);

		expect(pressed).toEqual(['study']);
	});

	valdiIt('offers pairing again when a source that is not paired is tapped', async (driver) => {
		const offered: Array<string> = [];
		const component = render(driver, {
			onPairAgain: (player) => {
				offered.push(player.id);
			},
			source: makePlayer('kitchen', { paired: false }),
		});

		elementById(component, 'player-kitchen')?.getAttribute('onTap')?.(touchEvent);

		expect(offered).toEqual(['kitchen']);
	});

	valdiIt('does nothing on a tap while the source is paired', async (driver) => {
		const component = render(driver, { source: makePlayer('kitchen') });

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

function labelValues(component: RenderedComponent): Array<unknown> {
	return elementTypeFind(componentGetElements(component), IRenderedElementViewClass.Label).map(
		(label) => label.getAttribute('value'),
	);
}

function makePlayer(id: string, overrides: Partial<Player> = {}): Player {
	return {
		assigned: null,
		baseUrl: 'http://192.168.1.42:45889',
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

function render(
	driver: IComponentTestDriver,
	overrides: Partial<PlayerGroupCardViewModel> & Pick<PlayerGroupCardViewModel, 'source'>,
) {
	return driver.renderComponent(
		PlayerGroupCard,
		{
			followers: [],
			onLongPress: () => {},
			onPairAgain: () => {},
			onToggle: () => {},
			...overrides,
		},
		undefined,
	);
}

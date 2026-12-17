import 'jasmine/src/jasmine';
import res from 'atolla_app/res';
import {
	DEFAULT_PLAYER_GROUP,
	type Player,
	PlayerStates,
	PlayerTiers,
} from 'atolla_app/src/models/Player';
import Strings from 'atolla_app/src/Strings';
import { theme } from 'atolla_app/src/theme';
import { SelectSourceModal } from 'atolla_app/src/ui/modals/SelectSourceModal';
import { elementTypeFind } from 'foundation/test/util/elementTypeFind';
import type { IRenderedElement } from 'valdi_core/src/IRenderedElement';
import { IRenderedElementViewClass } from 'valdi_test/test/IRenderedElementViewClass';
import type { IComponentTestDriver } from 'valdi_test/test/JSXTestUtils';
import { valdiIt } from 'valdi_test/test/JSXTestUtils';
import { styleAttribute, touchEvent } from '../util/testEvents';

describe('SelectSourceModal', () => {
	valdiIt('lists every player in the group under its title', async (driver) => {
		const component = render(driver, {});

		expect(labelValues(component)).toContain(Strings.playersSelectSourceTitle());
		expect(labelValues(component)).toContain(Strings.playersSelectSourceBody());
		expect(labelValues(component)).toContain('Kitchen');
		expect(labelValues(component)).toContain('Study');
	});

	valdiIt("shows each player's icon", async (driver) => {
		const component = render(driver, {});

		const icons = elementTypeFind(elements(component), IRenderedElementViewClass.Image).map(
			(image) => image.getAttribute('src'),
		);
		expect(icons).toEqual([
			res.players,
			res.players,
		]);
	});

	valdiIt("tints each player's icon with the accent", async (driver) => {
		const component = render(driver, {});

		const tints = elementTypeFind(elements(component), IRenderedElementViewClass.Image).map(
			(image) => image.getAttribute('tint'),
		);
		expect(tints).toEqual([
			theme.colors.active,
			theme.colors.active,
		]);
	});

	valdiIt('marks the player that leads now', async (driver) => {
		const component = render(driver, {});

		expect(styleAttribute(option(component, 'kitchen'), 'backgroundColor')).toBe(
			theme.colors.bgAccent,
		);
		expect(styleAttribute(option(component, 'study'), 'backgroundColor')).toBe(undefined);
	});

	valdiIt('picks the tapped player', async (driver) => {
		const picked: Array<string> = [];
		const component = render(driver, {
			onPick: (player) => {
				picked.push(player.id);
			},
		});

		option(component, 'study')?.getAttribute('onTap')?.(touchEvent);

		expect(picked).toEqual([
			'study',
		]);
	});

	valdiIt('will not pick a player that cannot be reached', async (driver) => {
		const component = render(driver, {
			players: [
				makePlayer('kitchen'),
				makePlayer('study', {
					reachable: false,
				}),
			],
		});

		expect(option(component, 'study')?.getAttribute('onTap')).toBe(undefined);
	});

	valdiIt('will not pick a player that is not paired', async (driver) => {
		const component = render(driver, {
			players: [
				makePlayer('kitchen'),
				makePlayer('study', {
					paired: false,
				}),
			],
		});

		expect(option(component, 'study')?.getAttribute('onTap')).toBe(undefined);
	});

	valdiIt('cancels from its cancel button', async (driver) => {
		let cancelled = 0;
		const component = render(driver, {
			onCancel: () => {
				cancelled += 1;
			},
		});

		elementById(component, 'select-source-cancel-btn')?.getAttribute('onTap')?.(touchEvent);

		expect(cancelled).toBe(1);
	});
});

interface Overrides {
	onCancel?: () => void;
	onPick?: (player: Player) => void;
	players?: Array<Player>;
}

function elementById(component: SelectSourceModal, id: string): IRenderedElement | undefined {
	return elementTypeFind(elements(component), IRenderedElementViewClass.View).find(
		(view) => view.getAttribute('accessibilityId') === id,
	);
}

function elements(component: SelectSourceModal): Array<IRenderedElement> {
	return component.renderer.getComponentRootElements(component, true);
}

function labelValues(component: SelectSourceModal): Array<unknown> {
	return elementTypeFind(elements(component), IRenderedElementViewClass.Label).map((label) =>
		label.getAttribute('value'),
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

function option(component: SelectSourceModal, id: string): IRenderedElement | undefined {
	return elementById(component, `select-source-${id}`);
}

function render(driver: IComponentTestDriver, overrides: Overrides) {
	return driver.renderComponent(
		SelectSourceModal,
		{
			onCancel: overrides.onCancel ?? (() => {}),
			onPick: overrides.onPick ?? (() => {}),
			players: overrides.players ?? [
				makePlayer('kitchen'),
				makePlayer('study'),
			],
			sourceId: 'kitchen',
		},
		undefined,
	);
}

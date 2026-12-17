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
import { PlayerRow } from 'atolla_app/src/ui/components/PlayerRow';
import { elementTypeFind } from 'foundation/test/util/elementTypeFind';
import type { IRenderedElement } from 'valdi_core/src/IRenderedElement';
import { IRenderedElementViewClass } from 'valdi_test/test/IRenderedElementViewClass';
import { valdiIt } from 'valdi_test/test/JSXTestUtils';
import { dragEvent, styleAttribute, touchEvent } from '../util/testEvents';

const KITCHEN_SOURCE = {
	host: '192.168.1.42',
	port: 45891,
	receiving: true,
};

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

describe('PlayerRow', () => {
	valdiIt('shows unreachable when the player did not answer', async (driver) => {
		const component = driver.renderComponent(
			PlayerRow,
			{
				onToggle: () => {},
				player: makePlayer({
					reachable: false,
				}),
				switching: false,
			},
			undefined,
		);

		expect(labelValues(component)).toContain(Strings.playersStatusUnreachable());
	});

	valdiIt('shows connected when nothing is wrong', async (driver) => {
		const component = driver.renderComponent(
			PlayerRow,
			{
				onToggle: () => {},
				player: makePlayer(),
				switching: false,
			},
			undefined,
		);

		expect(labelValues(component)).toContain(Strings.playersStatusConnected());
	});

	valdiIt('shows playing while the player plays', async (driver) => {
		const component = driver.renderComponent(
			PlayerRow,
			{
				onToggle: () => {},
				player: makePlayer({
					state: PlayerStates.playing,
				}),
				switching: false,
			},
			undefined,
		);

		expect(labelValues(component)).toContain(Strings.playersStatusPlaying());
	});

	valdiIt('shows paused while the player holds a paused queue', async (driver) => {
		const component = driver.renderComponent(
			PlayerRow,
			{
				onToggle: () => {},
				player: makePlayer({
					state: PlayerStates.paused,
				}),
				switching: false,
			},
			undefined,
		);

		expect(labelValues(component)).toContain(Strings.playersStatusPaused());
	});

	valdiIt('shows playing while audio reaches a follower', async (driver) => {
		const component = driver.renderComponent(
			PlayerRow,
			{
				onToggle: () => {},
				player: makePlayer({
					source: KITCHEN_SOURCE,
					state: PlayerStates.paused,
				}),
				switching: false,
			},
			undefined,
		);

		expect(labelValues(component)).toContain(Strings.playersStatusPlaying());
		expect(labelValues(component)).not.toContain(Strings.playersStatusPaused());
	});

	valdiIt('shows connected while nothing reaches a follower', async (driver) => {
		const component = driver.renderComponent(
			PlayerRow,
			{
				onToggle: () => {},
				player: makePlayer({
					source: {
						...KITCHEN_SOURCE,
						receiving: false,
					},
					state: PlayerStates.paused,
				}),
				switching: false,
			},
			undefined,
		);

		expect(labelValues(component)).toContain(Strings.playersStatusConnected());
		expect(labelValues(component)).not.toContain(Strings.playersStatusPaused());
	});

	valdiIt('prefers unreachable over the source a follower last reported', async (driver) => {
		const component = driver.renderComponent(
			PlayerRow,
			{
				onToggle: () => {},
				player: makePlayer({
					reachable: false,
					source: KITCHEN_SOURCE,
				}),
				switching: false,
			},
			undefined,
		);

		expect(labelValues(component)).toContain(Strings.playersStatusUnreachable());
		expect(labelValues(component)).not.toContain(Strings.playersStatusPlaying());
	});

	valdiIt('prefers unreachable over the last state it reported', async (driver) => {
		const component = driver.renderComponent(
			PlayerRow,
			{
				onToggle: () => {},
				player: makePlayer({
					reachable: false,
					state: PlayerStates.playing,
				}),
				switching: false,
			},
			undefined,
		);

		expect(labelValues(component)).not.toContain(Strings.playersStatusPlaying());
	});

	valdiIt('shows a phone for this device', async (driver) => {
		const component = driver.renderComponent(
			PlayerRow,
			{
				onToggle: () => {},
				player: makePlayer({
					id: 'this-device',
					isThisDevice: true,
				}),
				switching: false,
			},
			undefined,
		);

		expect(imageSources(component)).toContain(res.phone);
		expect(imageSources(component)).not.toContain(res.players);
	});

	valdiIt('shows a speaker for a player', async (driver) => {
		const component = driver.renderComponent(
			PlayerRow,
			{
				onToggle: () => {},
				player: makePlayer(),
				switching: false,
			},
			undefined,
		);

		expect(imageSources(component)).toContain(res.players);
		expect(imageSources(component)).not.toContain(res.phone);
	});

	valdiIt('shows the status instead of the address while the player is on', async (driver) => {
		const component = driver.renderComponent(
			PlayerRow,
			{
				onToggle: () => {},
				player: makePlayer(),
				switching: false,
			},
			undefined,
		);

		expect(labelValues(component)).not.toContain('192.168.1.42:45889');
	});

	valdiIt('shows the address of a player that is off, without its scheme', async (driver) => {
		const component = driver.renderComponent(
			PlayerRow,
			{
				onToggle: () => {},
				player: makePlayer({
					enabled: false,
				}),
				switching: false,
			},
			undefined,
		);

		expect(labelValues(component)).toContain('Kitchen');
		expect(labelValues(component)).toContain('192.168.1.42:45889');
	});

	valdiIt('names this device instead of showing an address', async (driver) => {
		const component = driver.renderComponent(
			PlayerRow,
			{
				onToggle: () => {},
				player: makePlayer({
					baseUrl: null,
					enabled: false,
					isThisDevice: true,
				}),
				switching: false,
			},
			undefined,
		);

		expect(labelValues(component)).toContain(Strings.playersThisDevice());
	});

	valdiIt('forwards a toggle with the value the switch moved to', async (driver) => {
		let received: boolean | undefined;
		const component = driver.renderComponent(
			PlayerRow,
			{
				onToggle: (enabled: boolean) => {
					received = enabled;
				},
				player: makePlayer({
					enabled: false,
				}),
				switching: false,
			},
			undefined,
		);

		elementById(component, 'player-kitchen-toggle')?.getAttribute('onTap')?.(touchEvent);

		expect(received).toBe(true);
	});

	valdiIt('shows a spinner in place of the toggle while the player switches on', async (driver) => {
		const component = driver.renderComponent(
			PlayerRow,
			{
				onToggle: () => {},
				player: makePlayer({
					enabled: false,
				}),
				switching: true,
			},
			undefined,
		);

		expect(elementById(component, 'player-kitchen-switching')).toBeDefined();
		expect(elementById(component, 'player-kitchen-toggle')).toBeUndefined();
	});

	valdiIt('marks a healthy player with the success dot', async (driver) => {
		const component = driver.renderComponent(
			PlayerRow,
			{
				onToggle: () => {},
				player: makePlayer(),
				switching: false,
			},
			undefined,
		);

		expect(dotColor(component)).toBe(theme.colors.success);
	});

	valdiIt('marks an unreachable player with the destructive dot', async (driver) => {
		const component = driver.renderComponent(
			PlayerRow,
			{
				onToggle: () => {},
				player: makePlayer({
					reachable: false,
				}),
				switching: false,
			},
			undefined,
		);

		expect(dotColor(component)).toBe(theme.colors.destructive);
	});

	valdiIt(
		'shows not paired with the destructive dot once the speaker refuses this phone',
		async (driver) => {
			const component = driver.renderComponent(
				PlayerRow,
				{
					onToggle: () => {},
					player: makePlayer({
						paired: false,
					}),
					switching: false,
				},
				undefined,
			);

			expect(labelValues(component)).toContain(Strings.playersStatusNotPaired());
			expect(dotColor(component)).toBe(theme.colors.destructive);
		},
	);

	valdiIt('shows not paired even while the speaker is switched off', async (driver) => {
		const component = driver.renderComponent(
			PlayerRow,
			{
				onToggle: () => {},
				player: makePlayer({
					enabled: false,
					paired: false,
				}),
				switching: false,
			},
			undefined,
		);

		expect(labelValues(component)).toContain(Strings.playersStatusNotPaired());
	});

	valdiIt('offers pairing again when a speaker that is not paired is tapped', async (driver) => {
		let offered = 0;
		const component = driver.renderComponent(
			PlayerRow,
			{
				onPairAgain: () => {
					offered += 1;
				},
				onToggle: () => {},
				player: makePlayer({
					paired: false,
				}),
				switching: false,
			},
			undefined,
		);

		row(component)?.getAttribute('onTap')?.(touchEvent);

		expect(offered).toBe(1);
	});

	valdiIt('does nothing on a tap while the speaker is paired', async (driver) => {
		const component = driver.renderComponent(
			PlayerRow,
			{
				onPairAgain: () => {},
				onToggle: () => {},
				player: makePlayer(),
				switching: false,
			},
			undefined,
		);

		expect(row(component)?.getAttribute('onTap')).toBe(undefined);
	});

	valdiIt('says nothing about state while the player is switched off', async (driver) => {
		const component = driver.renderComponent(
			PlayerRow,
			{
				onToggle: () => {},
				player: makePlayer({
					enabled: false,
				}),
				switching: false,
			},
			undefined,
		);

		expect(elementById(component, 'player-kitchen-status-dot')).toBe(undefined);
		expect(labelValues(component)).not.toContain(Strings.playersStatusConnected());
	});

	valdiIt('stays silent about state when a switched-off player is unreachable', async (driver) => {
		const component = driver.renderComponent(
			PlayerRow,
			{
				onToggle: () => {},
				player: makePlayer({
					enabled: false,
					reachable: false,
				}),
				switching: false,
			},
			undefined,
		);

		expect(elementById(component, 'player-kitchen-status-dot')).toBe(undefined);
		expect(labelValues(component)).not.toContain(Strings.playersStatusUnreachable());
	});

	valdiIt("draws the icon and name in the palette's colours", async (driver) => {
		const component = driver.renderComponent(
			PlayerRow,
			{
				onToggle: () => {},
				palette: PALETTE,
				player: makePlayer(),
				switching: false,
			},
			undefined,
		);

		const icon = elementTypeFind(rootElements(component), IRenderedElementViewClass.Image)[0];
		expect(icon?.getAttribute('tint')).toBe(PALETTE.accent.hex);
		expect(labelWithValue(component, 'Kitchen')?.getAttribute('color')).toBe(
			PALETTE.on_surface.hex,
		);
	});

	valdiIt('tints the icon with the accent with no palette', async (driver) => {
		const component = driver.renderComponent(
			PlayerRow,
			{
				onToggle: () => {},
				player: makePlayer(),
				switching: false,
			},
			undefined,
		);

		const icon = elementTypeFind(rootElements(component), IRenderedElementViewClass.Image)[0];
		expect(icon?.getAttribute('tint')).toBe(theme.colors.active);
	});

	valdiIt('asks to forget the player once swiped away', async (driver) => {
		let forgotten = 0;
		const component = driver.renderComponent(
			PlayerRow,
			{
				onForget: () => {
					forgotten += 1;
				},
				onToggle: () => {},
				player: makePlayer(),
				switching: false,
			},
			undefined,
		);

		const region = elementById(component, 'player-kitchen-swipe');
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

		expect(forgotten).toBe(1);
	});

	valdiIt('cannot be swiped away when nothing forgets it', async (driver) => {
		const component = driver.renderComponent(
			PlayerRow,
			{
				onToggle: () => {},
				player: makePlayer(),
				switching: false,
			},
			undefined,
		);

		expect(elementById(component, 'player-kitchen-swipe')?.getAttribute('onDrag')).toBe(undefined);
	});
});

type RenderedComponent = PlayerRow;

function dotColor(component: RenderedComponent): unknown {
	return styleAttribute(elementById(component, 'player-kitchen-status-dot'), 'backgroundColor');
}

function elementById(component: RenderedComponent, id: string): IRenderedElement | undefined {
	return elementTypeFind(rootElements(component), IRenderedElementViewClass.View).find(
		(element) => element.getAttribute('accessibilityId') === id,
	);
}

function imageSources(component: RenderedComponent): Array<unknown> {
	return elementTypeFind(rootElements(component), IRenderedElementViewClass.Image).map((image) =>
		image.getAttribute('src'),
	);
}

function labelValues(component: RenderedComponent): Array<unknown> {
	return elementTypeFind(rootElements(component), IRenderedElementViewClass.Label).map((label) =>
		label.getAttribute('value'),
	);
}

function labelWithValue(component: RenderedComponent, value: string): IRenderedElement | undefined {
	return elementTypeFind(rootElements(component), IRenderedElementViewClass.Label).find(
		(label) => label.getAttribute('value') === value,
	);
}

function makePlayer(overrides: Partial<Player> = {}): Player {
	return {
		assigned: null,
		baseUrl: 'http://192.168.1.42:45889',
		driver: null,
		enabled: true,
		group: DEFAULT_PLAYER_GROUP,
		icon: null,
		id: 'kitchen',
		isThisDevice: false,
		name: 'Kitchen',
		paired: true,
		reachable: true,
		source: null,
		state: PlayerStates.idle,
		tier: PlayerTiers.tight,
		...overrides,
	};
}

function rootElements(component: RenderedComponent): Array<IRenderedElement> {
	return component.renderer.getComponentRootElements(component, true);
}

function row(component: RenderedComponent): IRenderedElement | undefined {
	return elementById(component, 'player-kitchen');
}

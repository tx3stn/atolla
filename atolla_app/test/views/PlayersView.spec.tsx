import 'jasmine/src/jasmine';
import {
	DEFAULT_PLAYER_GROUP,
	type Player,
	PlayerStates,
	PlayerTiers,
} from 'atolla_app/src/models/Player';
import Strings from 'atolla_app/src/Strings';
import { ArtworkPaletteService } from 'atolla_app/src/services/ArtworkPaletteService';
import { ToastService } from 'atolla_app/src/services/ToastService';
import type { PlayerClientPort } from 'atolla_app/src/stores/Players';
import { PlayersStore } from 'atolla_app/src/stores/Players';
import { Preferences } from 'atolla_app/src/stores/Preferences';
import { PlayersView, type PlayersViewModel } from 'atolla_app/src/ui/views/PlayersView';
import type { Track } from 'atolla_core/src/models/Track';
import { PlaybackStore } from 'atolla_player/src/stores/Playback';
import type { ControllerCrypto } from 'atolla_sync/src/api/ControllerCrypto';
import type { PlayerAnswer } from 'atolla_sync/src/api/PlayerClient';
import { componentGetElements } from 'foundation/test/util/componentGetElements';
import { elementTypeFind } from 'foundation/test/util/elementTypeFind';
import { untilRenderComplete } from 'foundation/test/util/untilRenderComplete';
import { Component } from 'valdi_core/src/Component';
import type { IRenderedElement } from 'valdi_core/src/IRenderedElement';
import { DetachedSlot } from 'valdi_core/src/slot/DetachedSlot';
import { DetachedSlotRenderer } from 'valdi_core/src/slot/DetachedSlotRenderer';
import { IRenderedElementViewClass } from 'valdi_test/test/IRenderedElementViewClass';
import type { IComponentTestDriver } from 'valdi_test/test/JSXTestUtils';
import { InstrumentedComponentJSX, valdiIt } from 'valdi_test/test/JSXTestUtils';
import { dragEvent, editTextEvent, touchEvent } from '../util/testEvents';

interface PlayersViewHostViewModel {
	playersStore: PlayersStore;
	preferences: Preferences;
	toastService: ToastService;
}

class PlayersViewHost extends Component<PlayersViewHostViewModel> {
	private slot = new DetachedSlot();

	onRender(): void {
		<view>
			<PlayersView
				active={true}
				language='en'
				modalSlot={this.slot}
				paletteService={makePaletteService()}
				playbackStore={new PlaybackStore()}
				playersStore={this.viewModel.playersStore}
				preferences={this.viewModel.preferences}
				toastService={this.viewModel.toastService}
			/>
			<DetachedSlotRenderer detachedSlot={this.slot} />
		</view>;
	}
}

const KITCHEN = { baseUrl: 'http://192.168.1.42:45889', id: 'a', name: 'Kitchen' };
const STUDY = { baseUrl: 'http://192.168.1.51:45889', id: 'b', name: 'Study' };
const PAIRABLE = [KITCHEN, STUDY];

const DARK_HORSE: Track = {
	albumId: 'album-1',
	albumImageUrl: 'http://jellyfin.local/Items/album-1/Images/Primary',
	artistName: 'Converge',
	duration: 200,
	id: 'track-1',
	name: 'Dark Horse',
};

describe('PlayersView', () => {
	valdiIt('offers this phone and nothing else before anything is paired', async (driver) => {
		const component = render(driver, new PlayersStore({ seed: [] }));

		const players = accessibilityIds(component).filter(
			(id) => id.startsWith('player-') && !/-(status-dot|swipe|swipe-remove|toggle)$/.test(id),
		);
		expect(players).toEqual(['player-this-device']);
		expect(accessibilityIds(component)).toContain('players-add-btn');
	});

	valdiIt('renders a row per player', async (driver) => {
		const store = new PlayersStore({ seed: [makePlayer('a'), makePlayer('b')] });

		const component = render(driver, store);

		expect(accessibilityIds(component)).toContain('player-a');
		expect(accessibilityIds(component)).toContain('player-b');
	});

	valdiIt('groups the players that are on, led by the first of them', async (driver) => {
		const store = new PlayersStore({
			seed: [makePlayer('a', { enabled: false }), makePlayer('b'), makePlayer('c')],
		});

		const component = render(driver, store);

		expect(playerIdsWithin(component, 'players-group')).toEqual(['player-b', 'player-c']);
	});

	valdiIt('lists the players that are off under other players', async (driver) => {
		const store = new PlayersStore({
			seed: [
				makePlayer('a', { enabled: false }),
				makePlayer('b'),
				makePlayer('c', { enabled: false }),
			],
		});

		const component = render(driver, store);

		expect(playerIdsWithin(component, 'players-other')).toEqual(['player-a', 'player-c']);
	});

	valdiIt('shows no group while every player is off', async (driver) => {
		const store = new PlayersStore({ seed: [makePlayer('a', { enabled: false })] });

		const component = render(driver, store);

		expect(accessibilityIds(component)).not.toContain('players-group');
	});

	valdiIt('keeps the other players heading while no player is off', async (driver) => {
		const store = new PlayersStore({ seed: [makePlayer('a')] });

		const component = render(driver, store);

		expect(labelValues(component)).toContain(Strings.playersOtherPlayers());
	});

	valdiIt('says there are no other players while every player is on', async (driver) => {
		const store = new PlayersStore({ seed: [makePlayer('a'), makePlayer('b')] });

		const component = render(driver, store);

		expect(labelValues(component)).toContain(Strings.playersNoOtherPlayers());
	});

	valdiIt('drops the empty message once a player is off', async (driver) => {
		const store = new PlayersStore({
			seed: [makePlayer('a'), makePlayer('b', { enabled: false })],
		});

		const component = render(driver, store);

		expect(labelValues(component)).not.toContain(Strings.playersNoOtherPlayers());
	});

	valdiIt('leads with the first paired player when the first one on is not', async (driver) => {
		const store = new PlayersStore({
			seed: [makePlayer('a', { paired: false }), makePlayer('b')],
		});

		const component = render(driver, store);

		expect(playerIdsWithin(component, 'players-group')).toEqual(['player-b', 'player-a']);
	});

	valdiIt('keeps this device out of the group', async (driver) => {
		const store = new PlayersStore({ seed: [makePlayer('a')] });

		const component = render(driver, store);

		expect(accessibilityIds(component)).toContain('player-this-device');
		expect(playerIdsWithin(component, 'players-group')).toEqual(['player-a']);
	});

	valdiIt('shows this device as a card while it is on', async (driver) => {
		const component = render(driver, new PlayersStore({ seed: [] }));

		expect(playerIdsWithin(component, 'players-this-device')).toEqual(['player-this-device']);
	});

	valdiIt('shows this device as a row while it is off', async (driver) => {
		const store = new PlayersStore({ seed: [] });
		store.setEnabled('this-device', false);

		const component = render(driver, store);

		expect(accessibilityIds(component)).not.toContain('players-this-device');
		expect(accessibilityIds(component)).toContain('player-this-device');
	});

	valdiIt('shows the playing track on the group card', async (driver) => {
		const store = new PlayersStore({ seed: [makePlayer('a')] });
		store.setEnabled('this-device', false);
		const playbackStore = new PlaybackStore();
		playbackStore.playTracks([DARK_HORSE], 0);

		const component = renderPlaying(driver, store, playbackStore);

		expect(labelValuesWithin(component, 'players-group')).toContain('Dark Horse');
		expect(labelValuesWithin(component, 'players-group')).toContain('Converge');
	});

	valdiIt('picks up the track once playback starts', async (driver) => {
		const store = new PlayersStore({ seed: [makePlayer('a')] });
		const playbackStore = new PlaybackStore();
		const component = renderPlaying(driver, store, playbackStore);
		expect(labelValuesWithin(component, 'players-group')).not.toContain('Dark Horse');

		playbackStore.playTracks([DARK_HORSE], 0);

		expect(labelValuesWithin(component, 'players-group')).toContain('Dark Horse');
	});

	valdiIt('shows this device playing while the phone plays', async (driver) => {
		const playbackStore = new PlaybackStore();
		playbackStore.playTracks([DARK_HORSE], 0);

		const component = renderPlaying(driver, new PlayersStore({ seed: [] }), playbackStore);

		expect(labelValuesWithin(component, 'players-this-device')).toContain('Dark Horse');
		expect(labelValuesWithin(component, 'players-this-device')).toContain(
			Strings.playersStatusPlaying(),
		);
	});

	valdiIt('shows this device paused while the phone is paused', async (driver) => {
		const playbackStore = new PlaybackStore();
		playbackStore.playTracks([DARK_HORSE], 0);
		playbackStore.setPlaying(false);

		const component = renderPlaying(driver, new PlayersStore({ seed: [] }), playbackStore);

		expect(labelValuesWithin(component, 'players-this-device')).toContain(
			Strings.playersStatusPaused(),
		);
	});

	valdiIt('titles this device with the configured device name', async (driver) => {
		const store = new PlayersStore({ deviceName: () => 'Pocket Radio', seed: [] });

		const component = render(driver, store);

		expect(labelValues(component)).toContain('Pocket Radio');
	});

	valdiIt('switches a player on through the store', async (driver) => {
		const store = new PlayersStore({ seed: [makePlayer('a', { enabled: false })] });
		const component = render(driver, store);

		elementById(component, 'player-a-toggle')?.getAttribute('onTap')?.(touchEvent);

		expect(isEnabled(store, 'a')).toBe(true);
	});

	valdiIt('switches a player off through the store', async (driver) => {
		const store = new PlayersStore({ seed: [makePlayer('a', { enabled: true })] });
		const component = render(driver, store);

		elementById(component, 'player-a-toggle')?.getAttribute('onTap')?.(touchEvent);

		expect(isEnabled(store, 'a')).toBe(false);
	});

	valdiIt('toggles only the player whose switch was tapped', async (driver) => {
		const store = new PlayersStore({ seed: [makePlayer('a'), makePlayer('b')] });
		const component = render(driver, store);

		elementById(component, 'player-b-toggle')?.getAttribute('onTap')?.(touchEvent);

		expect(isEnabled(store, 'a')).toBe(true);
		expect(isEnabled(store, 'b')).toBe(false);
	});

	valdiIt('opens the add modal from the button', async (driver) => {
		const component = renderWithModals(driver, new PlayersStore({ seed: [] }));
		expect(accessibilityIds(component)).not.toContain('add-player-modal');

		elementById(component, 'players-add-btn')?.getAttribute('onTap')?.(touchEvent);

		expect(accessibilityIds(component)).toContain('add-player-modal');
	});

	valdiIt('puts a paired player into the list', async (driver) => {
		const store = new PlayersStore({
			createClient: () => ({
				hello: () =>
					Promise.resolve({
						headers: {},
						json: {
							apiVersions: [1],
							id: '0123456789abcdef',
							name: 'Kitchen',
							tier: 'tight',
							v: 1,
							version: '0.1.0',
						},
						status: 200,
					}) as ReturnType<PlayerClientPort['hello']>,
				mediaServer: () =>
					Promise.resolve<PlayerAnswer<unknown>>({
						headers: {},
						json: { version: 2 },
						status: 200,
					}) as ReturnType<PlayerClientPort['mediaServer']>,
				...pairsWithCode(),
				state: () =>
					Promise.resolve<PlayerAnswer<unknown>>({
						headers: {},
						json: { sourceHealth: { mediaServerUsers: [] } },
						status: 200,
					}) as ReturnType<PlayerClientPort['state']>,
			}),
			crypto: pairingCrypto(),
			seed: [],
		});
		const component = renderWithModals(driver, store);

		elementById(component, 'players-add-btn')?.getAttribute('onTap')?.(touchEvent);
		typeIntoModal(component, '192.168.1.42:45889');
		elementById(component, 'add-player-continue-btn')?.getAttribute('onTap')?.(touchEvent);
		await settle(component);

		typeIntoModal(component, '12345678');
		elementById(component, 'add-player-connect-btn')?.getAttribute('onTap')?.(touchEvent);
		await settle(component);

		expect(store.sections()[0].players.map((player) => player.id)).toEqual([
			'this-device',
			'0123456789abcdef',
		]);
		expect(accessibilityIds(component)).not.toContain('add-player-modal');
	});

	valdiIt('says so when a player already serves another media server', async (driver) => {
		const { shown, toastService } = recordToasts();
		const { store } = provisioningStore({ push: 409 });
		await store.pair(KITCHEN, '12345678');
		store.setEnabled(KITCHEN.id, true);

		await settle(render(driver, store, makePreferences(), toastService));

		expect(shown).toEqual([Strings.playersProvisionOtherServer('Kitchen')]);
	});

	valdiIt('says so when a player is no longer at that address', async (driver) => {
		const { shown, toastService } = recordToasts();
		const { asked, store } = provisioningStore({ moved: true });
		await store.pair(KITCHEN, '12345678');
		store.setEnabled(KITCHEN.id, true);

		await settle(render(driver, store, makePreferences(), toastService));

		expect(shown).toEqual([Strings.playersProvisionMoved('Kitchen')]);
		expect(asked).toEqual([]);
	});

	valdiIt('stays quiet when a player cannot be reached', async (driver) => {
		const { shown, toastService } = recordToasts();
		const { store } = provisioningStore({ unreachable: true });
		await store.pair(KITCHEN, '12345678');
		store.setEnabled(KITCHEN.id, true);

		await settle(render(driver, store, makePreferences(), toastService));

		expect(shown).toEqual([]);
	});

	valdiIt('interrupts once however many players are refused', async (driver) => {
		const { shown, toastService } = recordToasts();
		const { store } = provisioningStore({ push: 409 });
		await store.pair(KITCHEN, '12345678');
		store.setEnabled(KITCHEN.id, true);
		await store.pair(STUDY, '12345678');
		store.setEnabled(STUDY.id, true);

		await settle(render(driver, store, makePreferences(), toastService));

		expect(shown.length).toBe(1);
	});

	// The shell hides inactive tabs with style rather than unmounting them, so onCreate fires once
	// per launch and cannot be the trigger on its own.
	valdiIt('provisions when the tab becomes the active one', async () => {
		const { asked, store } = provisioningStore({});
		await store.pair(KITCHEN, '12345678');
		store.setEnabled(KITCHEN.id, true);
		const instrumented = InstrumentedComponentJSX.create(
			PlayersView,
			playersViewModel(store, { active: false }),
			undefined,
		);
		await settle(instrumented.getComponent());
		expect(asked).toEqual([]);

		instrumented.setViewModel(playersViewModel(store, { active: true }));
		await settle(instrumented.getComponent());

		expect(asked).toEqual([KITCHEN.baseUrl]);
	});

	valdiIt('does not provision again while the tab stays active', async () => {
		const { asked, store } = provisioningStore({});
		await store.pair(KITCHEN, '12345678');
		store.setEnabled(KITCHEN.id, true);
		const instrumented = InstrumentedComponentJSX.create(
			PlayersView,
			playersViewModel(store, { active: true }),
			undefined,
		);
		await settle(instrumented.getComponent());

		instrumented.setViewModel(playersViewModel(store, { active: true }));
		await settle(instrumented.getComponent());

		expect(asked).toEqual([KITCHEN.baseUrl]);
	});

	valdiIt('watches speaker status only while the tab is active', async () => {
		const store = new PlayersStore({ seed: [] });
		const stop = jasmine.createSpy('stop');
		const watch = spyOn(store, 'watchStatus').and.returnValue(stop);
		const instrumented = InstrumentedComponentJSX.create(
			PlayersView,
			playersViewModel(store, { active: false }),
			undefined,
		);
		expect(watch).not.toHaveBeenCalled();

		instrumented.setViewModel(playersViewModel(store, { active: true }));
		expect(watch).toHaveBeenCalledTimes(1);

		instrumented.setViewModel(playersViewModel(store, { active: false }));
		expect(stop).toHaveBeenCalledTimes(1);

		instrumented.destroy();
	});

	valdiIt('stops watching speaker status when the view goes away', async () => {
		const store = new PlayersStore({ seed: [] });
		const stop = jasmine.createSpy('stop');
		spyOn(store, 'watchStatus').and.returnValue(stop);
		const instrumented = InstrumentedComponentJSX.create(
			PlayersView,
			playersViewModel(store, { active: true }),
			undefined,
		);

		instrumented.destroy();

		expect(stop).toHaveBeenCalledTimes(1);
	});

	valdiIt('keeps going through the rest after one player is refused', async (driver) => {
		const { asked, store } = provisioningStore({ push: 409 });
		await store.pair(KITCHEN, '12345678');
		store.setEnabled(KITCHEN.id, true);
		await store.pair(STUDY, '12345678');
		store.setEnabled(STUDY.id, true);

		await settle(render(driver, store));

		expect(asked).toEqual([KITCHEN.baseUrl, STUDY.baseUrl]);
	});

	valdiIt('never asks this phone whether it holds a credential', async (driver) => {
		const { asked, store } = provisioningStore({});
		await store.pair(KITCHEN, '12345678');
		store.setEnabled(KITCHEN.id, true);

		await settle(render(driver, store));

		expect(asked).toEqual([KITCHEN.baseUrl]);
	});

	valdiIt('does not provision a player that is off when the tab opens', async (driver) => {
		const { asked, store } = provisioningStore({});
		await store.pair(KITCHEN, '12345678');

		await settle(render(driver, store));

		expect(asked).toEqual([]);
	});

	valdiIt('provisions a player once it is switched on', async (driver) => {
		const { asked, store } = provisioningStore({});
		await store.pair(KITCHEN, '12345678');
		const component = render(driver, store);
		await settle(component);

		elementById(component, 'player-a-toggle')?.getAttribute('onTap')?.(touchEvent);
		await settle(component);

		expect(asked).toEqual([KITCHEN.baseUrl]);
	});

	valdiIt(
		'says so when a player switched on is refused its credential, and leaves it on',
		async (driver) => {
			const { shown, toastService } = recordToasts();
			const { store } = provisioningStore({ push: 409 });
			await store.pair(KITCHEN, '12345678');
			const component = render(driver, store, makePreferences(), toastService);
			await settle(component);

			elementById(component, 'player-a-toggle')?.getAttribute('onTap')?.(touchEvent);
			await settle(component);

			expect(shown).toEqual([Strings.playersProvisionOtherServer('Kitchen')]);
			expect(isEnabled(store, KITCHEN.id)).toBe(true);
		},
	);

	valdiIt('does not provision a newly paired player until it is switched on', async (driver) => {
		const { asked, store } = provisioningStore({});
		const component = renderWithModals(driver, store);

		elementById(component, 'players-add-btn')?.getAttribute('onTap')?.(touchEvent);
		typeIntoModal(component, '192.168.1.42:45889');
		elementById(component, 'add-player-continue-btn')?.getAttribute('onTap')?.(touchEvent);
		await settle(component);
		typeIntoModal(component, '12345678');
		elementById(component, 'add-player-connect-btn')?.getAttribute('onTap')?.(touchEvent);
		await settle(component);

		expect(isEnabled(store, KITCHEN.id)).toBe(false);
		expect(asked).toEqual([]);
	});

	valdiIt('provisions a player that is paired again while it is on', async (driver) => {
		const { asked, store } = provisioningStore({});
		await store.pair(KITCHEN, '12345678');
		store.setEnabled(KITCHEN.id, true);
		const component = renderWithModals(driver, store);
		await settle(component);

		elementById(component, 'players-add-btn')?.getAttribute('onTap')?.(touchEvent);
		typeIntoModal(component, '192.168.1.42:45889');
		elementById(component, 'add-player-continue-btn')?.getAttribute('onTap')?.(touchEvent);
		await settle(component);
		typeIntoModal(component, '12345678');
		elementById(component, 'add-player-connect-btn')?.getAttribute('onTap')?.(touchEvent);
		await settle(component);

		expect(asked).toEqual([KITCHEN.baseUrl, KITCHEN.baseUrl]);
	});

	valdiIt('moves a player into the group once it is switched on', async (driver) => {
		const store = new PlayersStore({ seed: [makePlayer('a', { enabled: false })] });
		const component = render(driver, store);
		expect(playerIdsWithin(component, 'players-other')).toEqual(['player-a']);

		elementById(component, 'player-a-toggle')?.getAttribute('onTap')?.(touchEvent);

		expect(playerIdsWithin(component, 'players-group')).toEqual(['player-a']);
		expect(playerIdsWithin(component, 'players-other')).toEqual([]);
	});

	valdiIt('moves a player out of the group once it is switched off', async (driver) => {
		const store = new PlayersStore({ seed: [makePlayer('a'), makePlayer('b')] });
		const component = render(driver, store);

		elementById(component, 'player-a-toggle')?.getAttribute('onTap')?.(touchEvent);

		expect(playerIdsWithin(component, 'players-group')).toEqual(['player-b']);
		expect(playerIdsWithin(component, 'players-other')).toEqual(['player-a']);
	});

	valdiIt(
		'opens pairing for a speaker that is not paired when its card is tapped',
		async (driver) => {
			const component = renderWithModals(
				driver,
				new PlayersStore({ seed: [makePlayer('a', { paired: false })] }),
			);

			elementById(component, 'player-a')?.getAttribute('onTap')?.(touchEvent);
			await settle(component);

			expect(labelValues(component)).toContain(Strings.playersAddPairWith('Player a'));
		},
	);

	valdiIt('opens the forget modal once a player is swiped away', async (driver) => {
		const component = renderWithModals(driver, new PlayersStore({ seed: [makePlayer('a')] }));
		expect(accessibilityIds(component)).not.toContain('players-forget-confirm-btn');

		swipeAway(component, 'a');

		expect(accessibilityIds(component)).toContain('players-forget-confirm-btn');
	});

	valdiIt('opens the forget modal once a player that is off is swiped away', async (driver) => {
		const component = renderWithModals(
			driver,
			new PlayersStore({ seed: [makePlayer('a', { enabled: false })] }),
		);

		swipeAway(component, 'a');

		expect(accessibilityIds(component)).toContain('players-forget-confirm-btn');
	});

	valdiIt('forgets the player once the modal is confirmed', async (driver) => {
		const store = new PlayersStore({ seed: [makePlayer('a'), makePlayer('b')] });
		const component = renderWithModals(driver, store);

		swipeAway(component, 'a');
		elementById(component, 'players-forget-confirm-btn')?.getAttribute('onTap')?.(touchEvent);

		expect(store.sections()[0].players.map((player) => player.id)).toEqual(['this-device', 'b']);
		expect(accessibilityIds(component)).not.toContain('players-forget-confirm-btn');
	});

	valdiIt('keeps the player when the modal is cancelled', async (driver) => {
		const store = new PlayersStore({ seed: [makePlayer('a'), makePlayer('b')] });
		const component = renderWithModals(driver, store);

		swipeAway(component, 'a');
		elementById(component, 'players-forget-cancel-btn')?.getAttribute('onTap')?.(touchEvent);

		expect(store.sections()[0].players.map((player) => player.id)).toEqual([
			'this-device',
			'a',
			'b',
		]);
		expect(accessibilityIds(component)).not.toContain('players-forget-confirm-btn');
	});

	valdiIt('will not swipe this device away while it is on', async (driver) => {
		const component = renderWithModals(driver, new PlayersStore({ seed: [] }));

		swipeAway(component, 'this-device');

		expect(accessibilityIds(component)).not.toContain('players-forget-confirm-btn');
	});

	valdiIt('opens the source picker from a long press on the group', async (driver) => {
		const component = renderWithModals(
			driver,
			new PlayersStore({ seed: [makePlayer('a'), makePlayer('b')] }),
		);

		elementById(component, 'players-group')?.getAttribute('onLongPress')?.(touchEvent);

		expect(accessibilityIds(component)).toContain('select-source-modal');
	});

	valdiIt('makes the picked player the source', async (driver) => {
		const store = new PlayersStore({ seed: [makePlayer('a'), makePlayer('b')] });
		const component = renderWithModals(driver, store);

		elementById(component, 'players-group')?.getAttribute('onLongPress')?.(touchEvent);
		elementById(component, 'select-source-b')?.getAttribute('onTap')?.(touchEvent);

		expect(playerIdsWithin(component, 'players-group')).toEqual(['player-b', 'player-a']);
		expect(accessibilityIds(component)).not.toContain('select-source-modal');
	});

	valdiIt('keeps the source when the picker is cancelled', async (driver) => {
		const store = new PlayersStore({ seed: [makePlayer('a'), makePlayer('b')] });
		const component = renderWithModals(driver, store);

		elementById(component, 'players-group')?.getAttribute('onLongPress')?.(touchEvent);
		elementById(component, 'select-source-cancel-btn')?.getAttribute('onTap')?.(touchEvent);

		expect(playerIdsWithin(component, 'players-group')).toEqual(['player-a', 'player-b']);
		expect(accessibilityIds(component)).not.toContain('select-source-modal');
	});

	valdiIt('offers no picker while one player is on', async (driver) => {
		const component = render(driver, new PlayersStore({ seed: [makePlayer('a')] }));

		expect(elementById(component, 'players-group')?.getAttribute('onLongPress')).toBe(undefined);
	});

	valdiIt("offers no picker on this device's card", async (driver) => {
		const component = render(driver, new PlayersStore({ seed: [] }));

		expect(elementById(component, 'players-this-device')?.getAttribute('onLongPress')).toBe(
			undefined,
		);
	});

	valdiIt('will not swipe this device away while it is off', async (driver) => {
		const store = new PlayersStore({ seed: [] });
		store.setEnabled('this-device', false);
		const component = renderWithModals(driver, store);

		swipeAway(component, 'this-device');

		expect(accessibilityIds(component)).not.toContain('players-forget-confirm-btn');
	});
});

type RenderedComponent = Parameters<typeof componentGetElements>[0];

function isEnabled(store: PlayersStore, id: string): boolean | undefined {
	return store
		.sections()
		.flatMap((section) => section.players)
		.find((player) => player.id === id)?.enabled;
}

async function settle(component: Parameters<typeof untilRenderComplete>[0]): Promise<void> {
	await new Promise<void>((resolve) => {
		setTimeout(resolve, 0);
	});
	await untilRenderComplete(component);
}

function typeIntoModal(component: RenderedComponent, text: string): void {
	elementTypeFind(
		componentGetElements(component),
		IRenderedElementViewClass.TextField,
	)[0]?.getAttribute('onChange')?.(editTextEvent(text));
}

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

function swipeAway(component: RenderedComponent, id: string): void {
	const region = elementById(component, `player-${id}-swipe`);
	region?.getAttribute('onDrag')?.(
		dragEvent({ deltaX: -70, deltaY: 0, state: 1, velocityX: -100 }),
	);
	region?.getAttribute('onDrag')?.(
		dragEvent({ deltaX: -70, deltaY: 0, state: 2, velocityX: -100 }),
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
		driver: null,
		enabled: true,
		group: DEFAULT_PLAYER_GROUP,
		icon: null,
		id,
		isThisDevice: false,
		name: `Player ${id}`,
		paired: true,
		reachable: true,
		source: null,
		state: PlayerStates.idle,
		tier: PlayerTiers.tight,
		...overrides,
	};
}

function provisioningStore(options: { moved?: boolean; push?: number; unreachable?: boolean }) {
	const asked: Array<string> = [];

	const store = new PlayersStore({
		createClient: (baseUrl) => ({
			hello: () => {
				const player = PAIRABLE.find((candidate) => candidate.baseUrl === baseUrl);

				return Promise.resolve<PlayerAnswer<unknown>>({
					headers: {},
					json: {
						apiVersions: [1],
						id: options.moved ? 'somebody-else' : (player?.id ?? ''),
						name: player?.name ?? '',
						tier: 'tight',
						v: 1,
						version: '0.1.0',
					},
					status: 200,
				}) as ReturnType<PlayerClientPort['hello']>;
			},
			mediaServer: () =>
				Promise.resolve<PlayerAnswer<unknown>>({
					headers: {},
					json:
						options.push === undefined
							? { version: 2 }
							: { code: 'media_server_id_mismatch', status: options.push, title: 'x' },
					status: options.push ?? 200,
				}) as ReturnType<PlayerClientPort['mediaServer']>,
			...pairsWithCode(),
			state: () => {
				asked.push(baseUrl);

				return (
					options.unreachable
						? Promise.reject(new Error('no route'))
						: Promise.resolve<PlayerAnswer<unknown>>({
								headers: {},
								json: { sourceHealth: { mediaServerUsers: [] } },
								status: 200,
							})
				) as ReturnType<PlayerClientPort['state']>;
			},
		}),
		crypto: pairingCrypto(),
		provisioning: {
			mint: (player) =>
				Promise.resolve({
					accessToken: 'player-token',
					baseUrl: 'https://demo.jellyfin.local',
					deviceId: `atolla-${player.id}-user-1`,
					serverId: 'server-1',
					userId: 'user-1',
				}),
			userId: () => 'user-1',
		},
		seed: [],
	});

	return { asked, store };
}

const PLAYER_SHARE = 'player-share';
const PLAYER_CONFIRMATION = 'player-confirmation';

function pairingCrypto(): ControllerCrypto {
	return {
		finishPairing: (_secret, _sessionId, _initiatorShare, responderShare) =>
			responderShare === PLAYER_SHARE
				? {
						initiatorConfirmation: 'controller-confirmation',
						responderConfirmation: PLAYER_CONFIRMATION,
						token: 'a'.repeat(64),
					}
				: undefined,
		seal: () => '',
		signRequest: () => ({ header: '', nonce: '' }),
		startPairing: () => ({ secret: 'secret', sessionId: 'session', share: 'controller-share' }),
		unseal: () => undefined,
		verifyStaleRefusal: () => false,
	};
}

function pairsWithCode(): Pick<PlayerClientPort, 'pairConfirm' | 'pairStart'> {
	return {
		pairConfirm: () =>
			Promise.resolve({
				headers: {},
				json: { confirmation: PLAYER_CONFIRMATION },
				status: 200,
			}) as ReturnType<PlayerClientPort['pairConfirm']>,
		pairStart: () =>
			Promise.resolve({ headers: {}, json: { share: PLAYER_SHARE }, status: 200 }) as ReturnType<
				PlayerClientPort['pairStart']
			>,
	};
}

function recordToasts() {
	const toastService = new ToastService();
	const shown: Array<string> = [];

	toastService.subscribe(() => {
		const message = toastService.getCurrent()?.model.message;
		if (message !== undefined) {
			shown.push(message);
		}
	});

	return { shown, toastService };
}

function labelValuesWithin(component: RenderedComponent, id: string): Array<unknown> {
	const container = elementById(component, id);
	if (container === undefined) {
		return [];
	}

	return elementTypeFind([container], IRenderedElementViewClass.Label).map((label) =>
		label.getAttribute('value'),
	);
}

function makePaletteService(): ArtworkPaletteService {
	return new ArtworkPaletteService({
		clearAll: async () => {},
		loadPalette: async () => null,
		savePalette: async () => {},
	});
}

function makePreferences(): Preferences {
	return new Preferences({ fetchString: async () => '', storeString: async () => {} });
}

function playerIdsWithin(component: RenderedComponent, id: string): Array<string> {
	const container = elementById(component, id);
	if (container === undefined) {
		return [];
	}

	return elementTypeFind([container], IRenderedElementViewClass.View)
		.map((view) => view.getAttribute('accessibilityId'))
		.filter(
			(found): found is string =>
				typeof found === 'string' &&
				found.startsWith('player-') &&
				!/-(status-dot|swipe|swipe-remove|toggle)$/.test(found),
		);
}

function playersViewModel(
	playersStore: PlayersStore,
	overrides: Partial<PlayersViewModel> = {},
): PlayersViewModel {
	return {
		active: true,
		language: 'en',
		modalSlot: new DetachedSlot(),
		paletteService: makePaletteService(),
		playbackStore: new PlaybackStore(),
		playersStore,
		preferences: makePreferences(),
		toastService: new ToastService(),
		...overrides,
	};
}

function render(
	driver: IComponentTestDriver,
	playersStore: PlayersStore,
	preferences: Preferences = makePreferences(),
	toastService: ToastService = new ToastService(),
) {
	return driver.renderComponent(
		PlayersView,
		playersViewModel(playersStore, { preferences, toastService }),
		undefined,
	);
}

function renderPlaying(
	driver: IComponentTestDriver,
	playersStore: PlayersStore,
	playbackStore: PlaybackStore,
) {
	return driver.renderComponent(
		PlayersView,
		playersViewModel(playersStore, { playbackStore }),
		undefined,
	);
}

function renderWithModals(
	driver: IComponentTestDriver,
	playersStore: PlayersStore,
	preferences: Preferences = makePreferences(),
) {
	return driver.renderComponent(
		PlayersViewHost,
		{ playersStore, preferences, toastService: new ToastService() },
		undefined,
	);
}

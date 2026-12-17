import { describe, expect, it } from 'bun:test';
import { InMemoryKeyValueStore, type KeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import type { ControllerCrypto } from 'atolla_sync/src/api/ControllerCrypto';
import type {
	Hello,
	MediaServer,
	Member,
	Problem,
	StateSnapshot,
} from 'atolla_sync/src/api/generated';
import type { PlayerAnswer } from 'atolla_sync/src/api/PlayerClient';
import type { PendingRequest } from 'atolla_sync/src/api/Transport';
import {
	DEFAULT_PLAYER_GROUP,
	type Player,
	PlayerStates,
	PlayerTiers,
	type ProbedPlayer,
} from '../models/Player';
import type { NetworkTransport } from '../services/NetworkStatus';
import { PlayerErrors } from '../services/PlayerErrors';
import {
	PLAYERS_KEY,
	PLAYERS_ORDER_KEY,
	type PlayerClientPort,
	PlayersStore,
	THIS_DEVICE_ID,
} from './Players';

const PLAYER_SHARE = 'player-share';
const PLAYER_CONFIRMATION = 'player-confirmation';

function pairingCrypto(
	token = 'a'.repeat(64),
	startedWith: Array<Array<string>> = [],
): ControllerCrypto {
	return {
		finishPairing: (_secret, _sessionId, _initiatorShare, responderShare) =>
			responderShare === PLAYER_SHARE
				? {
						initiatorConfirmation: 'controller-confirmation',
						responderConfirmation: PLAYER_CONFIRMATION,
						token,
					}
				: undefined,
		seal: () => '',
		signRequest: () => ({
			header: '',
			nonce: '',
		}),
		startPairing: (...args) => {
			startedWith.push(args);
			return {
				secret: 'secret',
				sessionId: 'session',
				share: 'controller-share',
			};
		},
		unseal: () => undefined,
		verifyStaleRefusal: () => false,
	};
}

function pairsWithCode(): Pick<PlayerClientPort, 'pairConfirm' | 'pairStart'> {
	return {
		pairConfirm: () =>
			Promise.resolve({
				headers: {},
				json: {
					confirmation: PLAYER_CONFIRMATION,
				},
				status: 200,
			}) as ReturnType<PlayerClientPort['pairConfirm']>,
		pairStart: () =>
			Promise.resolve({
				headers: {},
				json: {
					share: PLAYER_SHARE,
				},
				status: 200,
			}) as ReturnType<PlayerClientPort['pairStart']>,
	};
}

describe('PlayersStore pair', () => {
	const KITCHEN: ProbedPlayer = {
		baseUrl: 'http://192.168.1.42:45889',
		id: '0123456789abcdef',
		name: 'Kitchen',
	};

	function pairing(
		start: () => Promise<PlayerAnswer<unknown>>,
		store?: KeyValueStore,
		confirm: () => Promise<PlayerAnswer<unknown>> = confirmed(PLAYER_CONFIRMATION),
	) {
		const startedWith: Array<Array<string>> = [];

		return {
			startedWith,
			store: new PlayersStore({
				controllerId: () => 'atolla-phone-1',
				createClient: () => ({
					driver: () => {
						throw new Error('pairing does not take the player over');
					},
					hello: () => {
						throw new Error('pairing does not greet the player again');
					},
					mediaServer: () => {
						throw new Error('pairing does not provision the player');
					},
					pairConfirm: () => confirm() as ReturnType<PlayerClientPort['pairConfirm']>,
					pairStart: () => start() as ReturnType<PlayerClientPort['pairStart']>,
					state: () => {
						throw new Error('pairing does not read the player state');
					},
				}),
				crypto: pairingCrypto('a'.repeat(64), startedWith),
				deviceName: () => 'Pixel 9 Pro',
				store,
			}),
		};
	}

	function started(): () => Promise<PlayerAnswer<unknown>> {
		return () =>
			Promise.resolve({
				headers: {},
				json: {
					share: PLAYER_SHARE,
				},
				status: 200,
			});
	}

	function confirmed(confirmation: string): () => Promise<PlayerAnswer<unknown>> {
		return () =>
			Promise.resolve({
				headers: {},
				json: {
					confirmation,
				},
				status: 200,
			});
	}

	function refused(status: number, problem: Partial<Problem>) {
		return () =>
			Promise.resolve({
				headers: {},
				json: {
					code: 'invalid_pairing_code',
					status,
					title: 'x',
					...problem,
				},
				status,
			});
	}

	it('puts a paired player in the list under the name it reported', async () => {
		const { store } = pairing(started());

		const player = await store.pair(KITCHEN, '12345678');

		expect(player.name).toBe('Kitchen');
		expect(player.baseUrl).toBe('http://192.168.1.42:45889');
		expect(ids(store)).toEqual([
			'this-device',
			'0123456789abcdef',
		]);
	});

	it('pairs as this phone, with the player it probed', async () => {
		const { startedWith, store } = pairing(started());

		await store.pair(KITCHEN, '12345678');

		expect(startedWith).toEqual([
			[
				'12345678',
				'atolla-phone-1',
				'Pixel 9 Pro',
				KITCHEN.id,
			],
		]);
	});

	it('keeps the token out of the player the views see', async () => {
		const { store } = pairing(started());

		const player = await store.pair(KITCHEN, '12345678');

		expect(Object.values(player)).not.toContain('a'.repeat(64));
	});

	it('restores a paired player, and its token, after a reload', async () => {
		const keyValueStore = new InMemoryKeyValueStore();
		const { store } = pairing(started(), keyValueStore);
		await store.pair(KITCHEN, '12345678');

		const reloaded = new PlayersStore({
			store: keyValueStore,
		});
		await reloaded.ensureLoaded();

		expect(ids(reloaded)).toEqual([
			'this-device',
			'0123456789abcdef',
		]);
		expect(reloaded.tokenFor('0123456789abcdef')).toBe('a'.repeat(64));
	});

	it('refuses a wrong code and adds nothing', async () => {
		const { store } = pairing(
			started(),
			undefined,
			refused(401, {
				code: 'invalid_pairing_code',
			}),
		);

		await expect(store.pair(KITCHEN, '00000000')).rejects.toMatchObject({
			err: 'invalid_pairing_code',
		});
		expect(ids(store)).toEqual([
			'this-device',
		]);
	});

	it('refuses a player that cannot prove it knows the code, and adds nothing', async () => {
		const { store } = pairing(started(), undefined, confirmed('someone-else-confirmation'));

		await expect(store.pair(KITCHEN, '12345678')).rejects.toBe(PlayerErrors.NOT_AN_ATOLLA_PLAYER);
		expect(ids(store)).toEqual([
			'this-device',
		]);
	});

	it('reports a throttled attempt as its own refusal, carrying the wait', async () => {
		const { store } = pairing(
			refused(429, {
				code: 'too_many_attempts',
				retryAfterSeconds: 4,
			}),
		);

		await expect(store.pair(KITCHEN, '12345678')).rejects.toMatchObject({
			detail: '4',
			err: 'too_many_attempts',
		});
	});

	it('reports a daemon that stopped answering as unreachable', async () => {
		const { store } = pairing(() => Promise.reject(new Error('gone')));

		await expect(store.pair(KITCHEN, '12345678')).rejects.toBe(PlayerErrors.PLAYER_UNREACHABLE);
	});

	it('replaces the record when the same player is paired again', async () => {
		const keyValueStore = new InMemoryKeyValueStore();
		const { store } = pairing(started(), keyValueStore);

		await store.pair(KITCHEN, '12345678');
		await store.pair(
			{
				...KITCHEN,
				name: 'Kitchen Speaker',
			},
			'87654321',
		);

		expect(ids(store)).toEqual([
			'this-device',
			'0123456789abcdef',
		]);
		expect(store.sections()[0].players[1].name).toBe('Kitchen Speaker');
	});

	it('pairs a player again that had stopped knowing this phone', async () => {
		const { store } = pairing(started());
		await store.pair(KITCHEN, '12345678');
		store.markNotPaired(KITCHEN.id);

		const player = await store.pair(KITCHEN, '12345678');

		expect(player.paired).toBe(true);
		expect(store.sections()[0].players[1].paired).toBe(true);
	});

	it('drops the token when a player is forgotten', async () => {
		const { store } = pairing(started());
		await store.pair(KITCHEN, '12345678');

		store.forget('0123456789abcdef');

		expect(store.tokenFor('0123456789abcdef')).toBe(undefined);
	});
});

describe('PlayersStore probe', () => {
	function probing(answer: () => Promise<PlayerAnswer<unknown>>) {
		const asked: Array<string> = [];

		return {
			asked,
			store: new PlayersStore({
				createClient: (baseUrl: string) => {
					asked.push(baseUrl);
					return {
						driver: () => {
							throw new Error('greeting a player does not take it over');
						},
						hello: () => answer() as ReturnType<PlayerClientPort['hello']>,
						mediaServer: () => {
							throw new Error('greeting a player does not provision it');
						},
						pairConfirm: () => {
							throw new Error('greeting a player does not pair with it');
						},
						pairStart: () => {
							throw new Error('greeting a player does not pair with it');
						},
						state: () => {
							throw new Error('greeting a player does not read its state');
						},
					};
				},
				seed: [],
			}),
		};
	}

	function answering<T>(json: T, status = 200): () => Promise<PlayerAnswer<T>> {
		return () =>
			Promise.resolve({
				headers: {},
				json,
				status,
			});
	}

	it('reports what the daemon calls itself', async () => {
		const { asked, store } = probing(answering(hello()));

		expect(await store.probe('192.168.1.42:45889')).toEqual({
			baseUrl: 'http://192.168.1.42:45889',
			id: '0123456789abcdef',
			name: 'Kitchen',
		});
		expect(asked).toEqual([
			'http://192.168.1.42:45889',
		]);
	});

	it('refuses an address it cannot make sense of', async () => {
		const { asked, store } = probing(answering(hello()));

		await expect(store.probe('not an address')).rejects.toBe(PlayerErrors.INVALID_ADDRESS);
		expect(asked).toEqual([]);
	});

	it('reports a host that never answers as unreachable', async () => {
		const { store } = probing(() => Promise.reject(PlayerErrors.PLAYER_TIMED_OUT));

		await expect(store.probe('192.168.1.42:45889')).rejects.toBe(PlayerErrors.PLAYER_UNREACHABLE);
	});

	it('reports a refused connection as unreachable too', async () => {
		const { store } = probing(() => Promise.reject(new Error('connection refused')));

		await expect(store.probe('192.168.1.42:45889')).rejects.toBe(PlayerErrors.PLAYER_UNREACHABLE);
	});

	it('refuses a host that answers something other than a greeting', async () => {
		const { store } = probing(
			answering({
				title: 'router admin',
			}),
		);

		await expect(store.probe('192.168.1.42:45889')).rejects.toBe(PlayerErrors.NOT_AN_ATOLLA_PLAYER);
	});

	it('refuses a greeting that arrives with a failure status', async () => {
		const { store } = probing(answering(hello(), 404));

		await expect(store.probe('192.168.1.42:45889')).rejects.toBe(PlayerErrors.NOT_AN_ATOLLA_PLAYER);
	});

	it('adds nothing to the list, since probing is not pairing', async () => {
		const { store } = probing(answering(hello()));
		let notifications = 0;
		store.subscribe(() => {
			notifications += 1;
		});

		await store.probe('192.168.1.42:45889');

		expect(ids(store)).toEqual([
			'this-device',
		]);
		expect(notifications).toBe(0);
	});
});

describe('PlayersStore', () => {
	it('flips a player enabled and tells subscribers', () => {
		const store = new PlayersStore({
			seed: [
				makePlayer('a', {
					enabled: false,
				}),
			],
		});
		let notifications = 0;
		store.subscribe(() => {
			notifications += 1;
		});

		store.setEnabled('a', true);

		expect(store.sections()[0].players[0].enabled).toBe(true);
		expect(notifications).toBe(1);
	});

	it('reports this device disabled once it is switched off', () => {
		const store = new PlayersStore();

		store.setEnabled(THIS_DEVICE_ID, false);

		expect(store.isThisDeviceEnabled()).toBe(false);
	});

	it('ignores setEnabled for an id it does not hold', () => {
		const store = new PlayersStore({
			seed: [
				makePlayer('a'),
			],
		});
		let notifications = 0;
		store.subscribe(() => {
			notifications += 1;
		});

		store.setEnabled('nope', false);

		expect(notifications).toBe(0);
	});

	it('stops telling a subscriber once it unsubscribes', () => {
		const store = new PlayersStore({
			seed: [
				makePlayer('a', {
					enabled: false,
				}),
			],
		});
		let notifications = 0;
		const unsubscribe = store.subscribe(() => {
			notifications += 1;
		});

		unsubscribe();
		store.setEnabled('a', true);

		expect(notifications).toBe(0);
	});

	it('forgets a player and tells subscribers', () => {
		const store = new PlayersStore({
			seed: [
				makePlayer('a'),
				makePlayer('b'),
			],
		});
		let notifications = 0;
		store.subscribe(() => {
			notifications += 1;
		});

		store.forget('a');

		expect(ids(store)).toEqual([
			'this-device',
			'b',
		]);
		expect(notifications).toBe(1);
	});

	it('refuses to forget this device', () => {
		const store = new PlayersStore({
			seed: [
				makePlayer('a'),
			],
		});

		store.forget('this-device');

		expect(ids(store)).toEqual([
			'this-device',
			'a',
		]);
	});
});

describe('PlayersStore reorder', () => {
	it('moves a player up the list and tells subscribers', () => {
		const store = new PlayersStore({
			seed: [
				makePlayer('a'),
				makePlayer('b'),
				makePlayer('c'),
			],
		});
		let notifications = 0;
		store.subscribe(() => {
			notifications += 1;
		});

		store.reorder(3, 1);

		expect(ids(store)).toEqual([
			'this-device',
			'c',
			'a',
			'b',
		]);
		expect(notifications).toBe(1);
	});

	it('moves a player down the list', () => {
		const store = new PlayersStore({
			seed: [
				makePlayer('a'),
				makePlayer('b'),
				makePlayer('c'),
			],
		});

		store.reorder(1, 3);

		expect(ids(store)).toEqual([
			'this-device',
			'b',
			'c',
			'a',
		]);
	});

	it('reorders against the current order, not the seed order', () => {
		const store = new PlayersStore({
			seed: [
				makePlayer('a'),
				makePlayer('b'),
				makePlayer('c'),
			],
		});

		store.reorder(3, 1);
		store.reorder(2, 3);

		expect(ids(store)).toEqual([
			'this-device',
			'c',
			'b',
			'a',
		]);
	});

	it('refuses to move this device off the top', () => {
		const store = new PlayersStore({
			seed: [
				makePlayer('a'),
				makePlayer('b'),
			],
		});
		let notifications = 0;
		store.subscribe(() => {
			notifications += 1;
		});

		store.reorder(0, 2);

		expect(ids(store)).toEqual([
			'this-device',
			'a',
			'b',
		]);
		expect(notifications).toBe(0);
	});

	it('does nothing when the indices match', () => {
		const store = new PlayersStore({
			seed: [
				makePlayer('a'),
				makePlayer('b'),
			],
		});
		let notifications = 0;
		store.subscribe(() => {
			notifications += 1;
		});

		store.reorder(2, 2);

		expect(ids(store)).toEqual([
			'this-device',
			'a',
			'b',
		]);
		expect(notifications).toBe(0);
	});

	it('lists the enabled speakers in the order the tab shows them', () => {
		const store = new PlayersStore({
			seed: [
				makePlayer('a'),
				makePlayer('b', {
					enabled: false,
				}),
				makePlayer('c'),
			],
		});

		store.reorder(3, 1);

		expect(store.enabledSpeakers().map((player) => player.id)).toEqual([
			'c',
			'a',
		]);
	});

	it.each([
		[
			'a source past the end',
			5,
			1,
		],
		[
			'a negative source',
			-1,
			1,
		],
		[
			'a destination past the end',
			1,
			5,
		],
		[
			'a negative destination',
			2,
			-1,
		],
	])('does nothing for %s', (_label, fromIndex, toIndex) => {
		const store = new PlayersStore({
			seed: [
				makePlayer('a'),
				makePlayer('b'),
			],
		});
		let notifications = 0;
		store.subscribe(() => {
			notifications += 1;
		});

		store.reorder(fromIndex, toIndex);

		expect(ids(store)).toEqual([
			'this-device',
			'a',
			'b',
		]);
		expect(notifications).toBe(0);
	});
});

describe('PlayersStore makeSource', () => {
	it('moves a player ahead of the current source', () => {
		const store = new PlayersStore({
			seed: [
				makePlayer('a'),
				makePlayer('b'),
				makePlayer('c'),
			],
		});

		store.makeSource('c');

		expect(store.enabledSpeakers().map((player) => player.id)).toEqual([
			'c',
			'a',
			'b',
		]);
	});

	it('leaves the players that are off where they are', () => {
		const store = new PlayersStore({
			seed: [
				makePlayer('a', {
					enabled: false,
				}),
				makePlayer('b'),
				makePlayer('c'),
			],
		});

		store.makeSource('c');

		expect(ids(store)).toEqual([
			'this-device',
			'a',
			'c',
			'b',
		]);
	});

	it('moves ahead of the first paired player, which is the one that leads', () => {
		const store = new PlayersStore({
			seed: [
				makePlayer('a', {
					paired: false,
				}),
				makePlayer('b'),
				makePlayer('c'),
			],
		});

		store.makeSource('c');

		expect(ids(store)).toEqual([
			'this-device',
			'a',
			'c',
			'b',
		]);
	});

	it('changes nothing when the player already leads', () => {
		const store = new PlayersStore({
			seed: [
				makePlayer('a'),
				makePlayer('b'),
			],
		});
		let notifications = 0;
		store.subscribe(() => {
			notifications += 1;
		});

		store.makeSource('a');

		expect(ids(store)).toEqual([
			'this-device',
			'a',
			'b',
		]);
		expect(notifications).toBe(0);
	});

	it('remembers the new order', async () => {
		const keyValueStore = new InMemoryKeyValueStore();
		new PlayersStore({
			seed: [
				makePlayer('a'),
				makePlayer('b'),
			],
			store: keyValueStore,
		}).makeSource('b');

		expect(await keyValueStore.fetchString(PLAYERS_ORDER_KEY)).toContain('"order":["b","a"]');
	});
});

describe('PlayersStore persisted order', () => {
	it('restores a saved order on reload', async () => {
		const keyValueStore = new InMemoryKeyValueStore();
		const seed = [
			makePlayer('a'),
			makePlayer('b'),
			makePlayer('c'),
		];
		new PlayersStore({
			seed,
			store: keyValueStore,
		}).reorder(3, 1);

		const reloaded = new PlayersStore({
			seed,
			store: keyValueStore,
		});
		await reloaded.ensureLoaded();

		expect(ids(reloaded)).toEqual([
			'this-device',
			'c',
			'a',
			'b',
		]);
	});

	it('keeps the seed order when nothing was ever saved', async () => {
		const store = new PlayersStore({
			seed: [
				makePlayer('a'),
				makePlayer('b'),
			],
		});

		await store.ensureLoaded();

		expect(ids(store)).toEqual([
			'this-device',
			'a',
			'b',
		]);
	});

	it('keeps the seed order when the saved blob is unreadable', async () => {
		const keyValueStore = new InMemoryKeyValueStore();
		await keyValueStore.storeString(PLAYERS_ORDER_KEY, 'not json');

		const store = new PlayersStore({
			seed: [
				makePlayer('a'),
				makePlayer('b'),
			],
			store: keyValueStore,
		});
		await store.ensureLoaded();

		expect(ids(store)).toEqual([
			'this-device',
			'a',
			'b',
		]);
	});

	it('keeps the seed order when the saved blob is a version it does not know', async () => {
		const keyValueStore = new InMemoryKeyValueStore();
		await keyValueStore.storeString(
			PLAYERS_ORDER_KEY,
			JSON.stringify({
				order: [
					'b',
					'a',
				],
				version: 2,
			}),
		);

		const store = new PlayersStore({
			seed: [
				makePlayer('a'),
				makePlayer('b'),
			],
			store: keyValueStore,
		});
		await store.ensureLoaded();

		expect(ids(store)).toEqual([
			'this-device',
			'a',
			'b',
		]);
	});

	it('reads each saved blob only once', async () => {
		const keyValueStore = new InMemoryKeyValueStore();
		await keyValueStore.storeString(
			PLAYERS_ORDER_KEY,
			JSON.stringify({
				order: [
					'b',
					'a',
				],
				version: 1,
			}),
		);
		const reads: Array<string> = [];
		const counted = {
			fetchString: (key: string) => {
				reads.push(key);
				return keyValueStore.fetchString(key);
			},
			storeString: (key: string, value: string) => keyValueStore.storeString(key, value),
		};

		const store = new PlayersStore({
			seed: [
				makePlayer('a'),
				makePlayer('b'),
			],
			store: counted,
		});
		await Promise.all([
			store.ensureLoaded(),
			store.ensureLoaded(),
		]);
		await store.ensureLoaded();

		expect(
			[
				...reads,
			].sort(),
		).toEqual(
			[
				PLAYERS_KEY,
				PLAYERS_ORDER_KEY,
			].sort(),
		);
	});

	it('tells subscribers once a saved order lands', async () => {
		const keyValueStore = new InMemoryKeyValueStore();
		await keyValueStore.storeString(
			PLAYERS_ORDER_KEY,
			JSON.stringify({
				order: [
					'b',
					'a',
				],
				version: 1,
			}),
		);
		const store = new PlayersStore({
			seed: [
				makePlayer('a'),
				makePlayer('b'),
			],
			store: keyValueStore,
		});
		let notifications = 0;
		store.subscribe(() => {
			notifications += 1;
		});

		await store.ensureLoaded();

		expect(notifications).toBe(1);
	});

	it('lets a reorder made before the load lands win over the saved order', async () => {
		const keyValueStore = new InMemoryKeyValueStore();
		await keyValueStore.storeString(
			PLAYERS_ORDER_KEY,
			JSON.stringify({
				order: [
					'c',
					'b',
					'a',
				],
				version: 1,
			}),
		);
		const store = new PlayersStore({
			seed: [
				makePlayer('a'),
				makePlayer('b'),
				makePlayer('c'),
			],
			store: keyValueStore,
		});

		const loading = store.ensureLoaded();
		store.reorder(1, 2);
		await loading;

		expect(ids(store)).toEqual([
			'this-device',
			'b',
			'a',
			'c',
		]);
	});

	it('keeps this device first even when the saved order names it last', async () => {
		const keyValueStore = new InMemoryKeyValueStore();
		await keyValueStore.storeString(
			PLAYERS_ORDER_KEY,
			JSON.stringify({
				order: [
					'b',
					'a',
					'this-device',
				],
				version: 1,
			}),
		);

		const store = new PlayersStore({
			seed: [
				makePlayer('a'),
				makePlayer('b'),
			],
			store: keyValueStore,
		});
		await store.ensureLoaded();

		expect(ids(store)).toEqual([
			'this-device',
			'b',
			'a',
		]);
	});

	it('keeps this device first after another player is reordered', () => {
		const store = new PlayersStore({
			seed: [
				makePlayer('a'),
				makePlayer('b'),
			],
		});

		store.reorder(2, 1);

		expect(ids(store)).toEqual([
			'this-device',
			'b',
			'a',
		]);
	});

	it('sorts a player the saved order has never seen to the bottom', async () => {
		const keyValueStore = new InMemoryKeyValueStore();
		await keyValueStore.storeString(
			PLAYERS_ORDER_KEY,
			JSON.stringify({
				order: [
					'c',
					'b',
				],
				version: 1,
			}),
		);

		const store = new PlayersStore({
			seed: [
				makePlayer('a'),
				makePlayer('b'),
				makePlayer('c'),
			],
			store: keyValueStore,
		});
		await store.ensureLoaded();

		expect(ids(store)).toEqual([
			'this-device',
			'c',
			'b',
			'a',
		]);
	});

	it('puts a newly paired player at the bottom of a saved order', async () => {
		const keyValueStore = new InMemoryKeyValueStore();
		const store = new PlayersStore({
			createClient: () => ({
				driver: () => {
					throw new Error('pairing does not take the player over');
				},
				hello: () => {
					throw new Error('pairing does not greet the player again');
				},
				mediaServer: () => {
					throw new Error('pairing does not provision the player');
				},
				...pairsWithCode(),
				state: () => {
					throw new Error('pairing does not read the player state');
				},
			}),
			crypto: pairingCrypto(),
			seed: [
				makePlayer('a'),
				makePlayer('b'),
			],
			store: keyValueStore,
		});
		store.reorder(2, 1);

		const paired = await store.pair(
			{
				baseUrl: 'http://192.168.1.99:45889',
				id: 'new',
				name: 'New',
			},
			'12345678',
		);

		expect(ids(store)).toEqual([
			'this-device',
			'b',
			'a',
			paired.id,
		]);
	});

	it('drops a forgotten player from the order on the next write', async () => {
		const keyValueStore = new InMemoryKeyValueStore();
		const store = new PlayersStore({
			seed: [
				makePlayer('a'),
				makePlayer('b'),
				makePlayer('c'),
			],
			store: keyValueStore,
		});
		store.reorder(2, 0);

		store.forget('a');
		store.reorder(1, 0);

		expect(await savedOrder(keyValueStore)).toEqual([
			'b',
			'c',
		]);
	});
});

describe('PlayersStore provision', () => {
	const KITCHEN: ProbedPlayer = {
		baseUrl: 'http://192.168.1.42:45889',
		id: '0123456789abcdef',
		name: 'Kitchen',
	};

	const CREDENTIAL: MediaServer = {
		accessToken: 'kitchen-token',
		baseUrl: 'https://demo.jellyfin.local',
		deviceId: 'atolla-0123456789abcdef-user-1',
		serverId: 'server-1',
		userId: 'user-1',
	};

	interface Options {
		greeting?: () => Promise<PlayerAnswer<unknown>>;
		held?: Array<string>;
		mint?: () => Promise<MediaServer>;
		networkTransport?: NetworkTransport;
		push?: PlayerAnswer<unknown>;
		state?: () => Promise<PlayerAnswer<unknown>>;
		userId?: string;
		withoutProvisioning?: boolean;
	}

	function answer(json: unknown, status = 200): PlayerAnswer<unknown> {
		return {
			headers: {},
			json,
			status,
		};
	}

	function provisioning(options: Options = {}) {
		const greetings: Array<string> = [];
		const mints: Array<Player> = [];
		const pushes: Array<{
			body: MediaServer;
			token: string;
		}> = [];
		const reads: Array<string> = [];

		const store = new PlayersStore({
			controllerId: () => 'atolla-phone-1',
			createClient: (baseUrl: string) => ({
				driver: () => {
					throw new Error('provisioning does not take the player over');
				},
				hello: () => {
					greetings.push(baseUrl);
					return (options.greeting?.() ?? Promise.resolve(answer(hello()))) as ReturnType<
						PlayerClientPort['hello']
					>;
				},
				mediaServer: (token: string, body: MediaServer) => {
					pushes.push({
						body,
						token,
					});
					return Promise.resolve(
						options.push ??
							answer({
								version: 2,
							}),
					) as ReturnType<PlayerClientPort['mediaServer']>;
				},
				...pairsWithCode(),
				state: (token: string) => {
					reads.push(token);
					return (options.state?.() ??
						Promise.resolve(
							answer({
								sourceHealth: {
									mediaServerUsers: options.held ?? [],
								},
							}),
						)) as ReturnType<PlayerClientPort['state']>;
				},
			}),
			crypto: pairingCrypto(),
			deviceName: () => 'Pixel 9 Pro',
			networkTransport: () => options.networkTransport ?? 'none',
			provisioning: options.withoutProvisioning
				? undefined
				: {
						mint: (player: Player) => {
							mints.push(player);
							return options.mint?.() ?? Promise.resolve(CREDENTIAL);
						},
						userId: () => options.userId ?? 'user-1',
					},
		});

		return {
			greetings,
			mints,
			pushes,
			reads,
			store,
		};
	}

	async function paired(options: Options = {}) {
		const harness = provisioning(options);
		await harness.store.pair(KITCHEN, '12345678');

		return harness;
	}

	it('gives the player a credential when its account is missing', async () => {
		const { pushes, store } = await paired({
			held: [],
		});

		await store.provision(KITCHEN.id);

		expect(pushes).toEqual([
			{
				body: CREDENTIAL,
				token: 'a'.repeat(64),
			},
		]);
	});

	it('mints and pushes once when asked twice at the same time', async () => {
		const { mints, pushes, store } = await paired({
			held: [],
		});

		await Promise.all([
			store.provision(KITCHEN.id),
			store.provision(KITCHEN.id),
		]);

		expect(mints.length).toBe(1);
		expect(pushes.length).toBe(1);
	});

	it('provisions again once the last one has finished', async () => {
		const { mints, store } = await paired({
			held: [],
		});

		await store.provision(KITCHEN.id);
		await store.provision(KITCHEN.id);

		expect(mints.length).toBe(2);
	});

	it('mints nothing when the player already holds that account', async () => {
		const { mints, pushes, store } = await paired({
			held: [
				'user-1',
			],
		});

		await store.provision(KITCHEN.id);

		expect(mints).toEqual([]);
		expect(pushes).toEqual([]);
	});

	it('pushes alongside another household member', async () => {
		const { pushes, store } = await paired({
			held: [
				'user-2',
			],
		});

		await store.provision(KITCHEN.id);

		expect(pushes.length).toBe(1);
	});

	it('leaves a player that has not said what it holds alone', async () => {
		const { pushes, store } = await paired({
			state: () => Promise.resolve(answer({})),
		});

		await store.provision(KITCHEN.id);

		expect(pushes).toEqual([]);
	});

	it('surfaces the refusal when the player serves another media server', async () => {
		const { store } = await paired({
			push: answer(
				{
					code: 'media_server_id_mismatch',
					status: 409,
					title: 'x',
				},
				409,
			),
		});

		await expect(store.provision(KITCHEN.id)).rejects.toHaveProperty(
			'err',
			'media_server_id_mismatch',
		);
	});

	it('surfaces a pairing token the player no longer honours', async () => {
		const { store } = await paired({
			state: () =>
				Promise.resolve(
					answer(
						{
							code: 'invalid_token',
							status: 401,
							title: 'x',
						},
						401,
					),
				),
		});

		await expect(store.provision(KITCHEN.id)).rejects.toHaveProperty('err', 'invalid_token');
	});

	it('marks a player that no longer honours its token not paired', async () => {
		const { store } = await paired({
			state: () =>
				Promise.resolve(
					answer(
						{
							code: 'invalid_token',
							status: 401,
							title: 'x',
						},
						401,
					),
				),
		});

		await store.provision(KITCHEN.id).catch(() => {});

		expect(store.sections()[0].players[1].paired).toBe(false);
	});

	it("keeps a player paired when it refuses this phone's clock", async () => {
		const { store } = await paired({
			state: () =>
				Promise.resolve(
					answer(
						{
							code: 'stale_request',
							status: 401,
							title: 'x',
						},
						401,
					),
				),
		});

		await expect(store.provision(KITCHEN.id)).rejects.toHaveProperty('err', 'stale_request');
		expect(store.sections()[0].players[1].paired).toBe(true);
	});

	it('marks a player that refuses the credential for an unknown token not paired', async () => {
		const { store } = await paired({
			push: answer(
				{
					code: 'invalid_token',
					status: 401,
					title: 'x',
				},
				401,
			),
		});

		await store.provision(KITCHEN.id).catch(() => {});

		expect(store.sections()[0].players[1].paired).toBe(false);
	});

	it("keeps a player paired when it refuses the credential for this phone's clock", async () => {
		const { store } = await paired({
			push: answer(
				{
					code: 'stale_request',
					status: 401,
					title: 'x',
				},
				401,
			),
		});

		await expect(store.provision(KITCHEN.id)).rejects.toHaveProperty('err', 'stale_request');
		expect(store.sections()[0].players[1].paired).toBe(true);
	});

	it('reports a player that never answers as unreachable', async () => {
		const { store } = await paired({
			state: () => Promise.reject(new Error('no route')),
		});

		await expect(store.provision(KITCHEN.id)).rejects.toHaveProperty(
			'err',
			PlayerErrors.PLAYER_UNREACHABLE.err,
		);
	});

	it('does nothing while nobody is signed in', async () => {
		const { mints, pushes, store } = await paired({
			held: [],
			userId: '',
		});

		await store.provision(KITCHEN.id);

		expect(mints).toEqual([]);
		expect(pushes).toEqual([]);
	});

	it('does nothing when the store was built without provisioning', async () => {
		const { pushes, store } = await paired({
			held: [],
			withoutProvisioning: true,
		});

		await store.provision(KITCHEN.id);

		expect(pushes).toEqual([]);
	});

	it('does nothing for a player it has never paired with', async () => {
		const { pushes, store } = provisioning({
			held: [],
		});

		await store.provision('unknown');

		expect(pushes).toEqual([]);
	});

	it('sends nothing to a player that is not the one we paired with', async () => {
		const { mints, pushes, reads, store } = await paired({
			greeting: () =>
				Promise.resolve(
					answer(
						hello({
							id: 'ffffffffffffffff',
						}),
					),
				),
		});

		await expect(store.provision(KITCHEN.id)).rejects.toHaveProperty(
			'err',
			PlayerErrors.NOT_THE_PAIRED_PLAYER.err,
		);
		expect(reads).toEqual([]);
		expect(mints).toEqual([]);
		expect(pushes).toEqual([]);
	});

	it('greets a player before it sends the pairing token', async () => {
		const { greetings, reads, store } = await paired({
			held: [],
		});

		await store.provision(KITCHEN.id);

		expect(greetings).toEqual([
			KITCHEN.baseUrl,
		]);
		expect(reads).toEqual([
			'a'.repeat(64),
		]);
	});

	it('reports a player whose greeting never answers as unreachable', async () => {
		const { reads, store } = await paired({
			greeting: () => Promise.reject(new Error('no route')),
		});

		await expect(store.provision(KITCHEN.id)).rejects.toHaveProperty(
			'err',
			PlayerErrors.PLAYER_UNREACHABLE.err,
		);
		expect(reads).toEqual([]);
	});

	it('does not reach for a player on mobile data', async () => {
		const { greetings, pushes, store } = await paired({
			held: [],
			networkTransport: 'cellular',
		});

		await store.provision(KITCHEN.id);

		expect(greetings).toEqual([]);
		expect(pushes).toEqual([]);
	});

	it('provisions over wifi', async () => {
		const { pushes, store } = await paired({
			held: [],
			networkTransport: 'wifi',
		});

		await store.provision(KITCHEN.id);

		expect(pushes.length).toBe(1);
	});

	it('provisions when nothing reports a transport at all', async () => {
		const { pushes, store } = await paired({
			held: [],
			networkTransport: 'none',
		});

		await store.provision(KITCHEN.id);

		expect(pushes.length).toBe(1);
	});
});

describe('PlayersStore switching on', () => {
	const KITCHEN: ProbedPlayer = {
		baseUrl: 'http://192.168.1.42:45889',
		id: '0123456789abcdef',
		name: 'Kitchen',
	};
	const LOUNGE_SOURCE = {
		host: '192.168.1.43',
		port: 45891,
		receiving: true,
	};
	const TABLET = {
		controllerId: 'tablet-1',
		controllerName: 'lounge tablet',
	};
	const THIS_PHONE = {
		controllerId: 'atolla-phone-1',
		controllerName: 'pixel 8',
	};

	type Answer = () => Promise<PlayerAnswer<unknown>>;

	interface Options {
		driver?: Answer;
		state?: Answer;
	}

	function answer(json: unknown, status = 200): PlayerAnswer<unknown> {
		return {
			headers: {},
			json,
			status,
		};
	}

	function refused(status: number, code: string): Answer {
		return () =>
			Promise.resolve(
				answer(
					{
						code,
						status,
						title: 'x',
					},
					status,
				),
			);
	}

	function reporting(member: Partial<Member>): Answer {
		const snapshot: StateSnapshot = {
			group: DEFAULT_PLAYER_GROUP,
			leader: KITCHEN.id,
			members: [
				{
					assigned: true,
					enabled: true,
					id: KITCHEN.id,
					name: KITCHEN.name,
					state: PlayerStates.idle,
					tier: PlayerTiers.tight,
					...member,
				},
			],
			playback: {
				isPlaying: false,
				loopMode: 'none',
				positionAtMs: 0,
				positionMs: 0,
			},
			queue: {
				trackIndex: 0,
				tracks: [],
			},
			version: 3,
		};

		return () => Promise.resolve(answer(snapshot));
	}

	function unanswered(): Answer {
		return () => Promise.reject(PlayerErrors.PLAYER_TIMED_OUT);
	}

	async function switching(options: Options = {}) {
		const takeOvers: Array<string> = [];
		const store = new PlayersStore({
			controllerId: () => THIS_PHONE.controllerId,
			createClient: () => ({
				driver: (token: string) => {
					takeOvers.push(token);
					return (options.driver?.() ?? Promise.resolve(answer(undefined, 204))) as ReturnType<
						PlayerClientPort['driver']
					>;
				},
				hello: () => {
					throw new Error('switching on does not greet the player');
				},
				mediaServer: () => {
					throw new Error('switching on does not provision the player');
				},
				...pairsWithCode(),
				state: () => (options.state ?? reporting({}))() as ReturnType<PlayerClientPort['state']>,
			}),
			crypto: pairingCrypto(),
		});
		await store.pair(KITCHEN, '12345678');

		const kitchen = () =>
			store
				.sections()
				.flatMap((section) => section.players)
				.find((player) => player.id === KITCHEN.id);

		return {
			kitchen,
			store,
			takeOvers,
		};
	}

	it('names the controller playing on a player', async () => {
		const { store } = await switching({
			state: reporting({
				driver: TABLET,
				state: PlayerStates.playing,
			}),
		});

		expect(await store.inUseBy(KITCHEN.id)).toEqual(TABLET);
	});

	it('names the controller whose music a follower is receiving', async () => {
		const { store } = await switching({
			state: reporting({
				driver: TABLET,
				source: LOUNGE_SOURCE,
				state: PlayerStates.paused,
			}),
		});

		expect(await store.inUseBy(KITCHEN.id)).toEqual(TABLET);
	});

	it('names nobody while the player is paused', async () => {
		const { store } = await switching({
			state: reporting({
				driver: TABLET,
				state: PlayerStates.paused,
			}),
		});

		expect(await store.inUseBy(KITCHEN.id)).toBeNull();
	});

	it('names nobody while a follower has joined a source but nothing arrives', async () => {
		const { store } = await switching({
			state: reporting({
				driver: TABLET,
				source: {
					...LOUNGE_SOURCE,
					receiving: false,
				},
				state: PlayerStates.paused,
			}),
		});

		expect(await store.inUseBy(KITCHEN.id)).toBeNull();
	});

	it('names nobody while this phone is the one playing on it', async () => {
		const { store } = await switching({
			state: reporting({
				driver: THIS_PHONE,
				state: PlayerStates.playing,
			}),
		});

		expect(await store.inUseBy(KITCHEN.id)).toBeNull();
	});

	it('reports a player that does not answer the read as unreachable', async () => {
		const { store } = await switching({
			state: unanswered(),
		});

		await expect(store.inUseBy(KITCHEN.id)).rejects.toHaveProperty(
			'err',
			PlayerErrors.PLAYER_UNREACHABLE.err,
		);
	});

	it('marks a player that no longer knows this phone not paired', async () => {
		const { kitchen, store } = await switching({
			state: refused(401, 'invalid_token'),
		});

		await expect(store.inUseBy(KITCHEN.id)).rejects.toHaveProperty('err', 'invalid_token');
		expect(kitchen()?.paired).toBe(false);
	});

	it("keeps a player paired when it refuses this phone's clock", async () => {
		const { kitchen, store } = await switching({
			state: refused(401, 'stale_request'),
		});

		await expect(store.inUseBy(KITCHEN.id)).rejects.toHaveProperty('err', 'stale_request');
		expect(kitchen()?.paired).toBe(true);
	});

	it('takes a player over with the token it was paired with', async () => {
		const { store, takeOvers } = await switching();

		await store.takeOver(KITCHEN.id);

		expect(takeOvers).toEqual([
			'a'.repeat(64),
		]);
	});

	it('marks a player that refuses the takeover for an unknown token not paired', async () => {
		const { kitchen, store } = await switching({
			driver: refused(401, 'invalid_token'),
		});

		await expect(store.takeOver(KITCHEN.id)).rejects.toHaveProperty('err', 'invalid_token');
		expect(kitchen()?.paired).toBe(false);
	});

	it('surfaces a takeover the player could not make', async () => {
		const { store } = await switching({
			driver: refused(500, 'internal'),
		});

		await expect(store.takeOver(KITCHEN.id)).rejects.toHaveProperty('err', 'internal');
	});

	it('reports a player that does not answer the takeover as unreachable', async () => {
		const { store } = await switching({
			driver: unanswered(),
		});

		await expect(store.takeOver(KITCHEN.id)).rejects.toHaveProperty(
			'err',
			PlayerErrors.PLAYER_UNREACHABLE.err,
		);
	});
});

describe('PlayersStore status', () => {
	const SPEAKER = {
		baseUrl: 'http://192.168.1.42:45889',
		enabled: true,
		icon: null,
		id: '0123456789abcdef',
		name: 'Kitchen',
		token: 'k'.repeat(64),
	};

	const LOUNGE_SOURCE = {
		host: '192.168.1.43',
		port: 45891,
		receiving: true,
	};
	const PHONE_DRIVER = {
		controllerId: 'phone-1',
		controllerName: 'pixel 8',
	};
	const THIS_PHONE = {
		controllerId: 'atolla-phone-1',
		controllerName: 'pixel 9 pro',
	};

	type StatusAnswer = () => PendingRequest<PlayerAnswer<StateSnapshot | Problem | undefined>>;

	function answered(status: number, json?: StateSnapshot | Problem): StatusAnswer {
		return () =>
			Object.assign(
				Promise.resolve({
					headers: {},
					json,
					status,
				}),
				{
					cancel: () => {},
				},
			);
	}

	function unanswered(): StatusAnswer {
		return () =>
			Object.assign(Promise.reject(new Error('timed out')), {
				cancel: () => {},
			});
	}

	function held() {
		let release: (json: StateSnapshot) => void = () => {};
		const answer: StatusAnswer = () =>
			Object.assign(
				new Promise<PlayerAnswer<StateSnapshot>>((resolve) => {
					release = (json) =>
						resolve({
							headers: {},
							json,
							status: 200,
						});
				}),
				{
					cancel: () => {},
				},
			);

		return {
			answer,
			release: (json: StateSnapshot) => release(json),
		};
	}

	const CREDENTIAL: MediaServer = {
		accessToken: 'kitchen-token',
		baseUrl: 'https://demo.jellyfin.local',
		deviceId: 'atolla-0123456789abcdef-user-1',
		serverId: 'server-1',
		userId: 'user-1',
	};

	interface WatchOptions {
		enabled?: boolean;
		retries?: boolean;
		userId?: string;
	}

	function settled<T>(json: T, status = 200): Promise<PlayerAnswer<T>> {
		return Promise.resolve({
			headers: {},
			json,
			status,
		});
	}

	async function watching(answers: Array<StatusAnswer>, options: WatchOptions = {}) {
		const keyValueStore = new InMemoryKeyValueStore();
		await keyValueStore.storeString(
			PLAYERS_KEY,
			JSON.stringify({
				players: [
					{
						...SPEAKER,
						enabled: options.enabled ?? true,
					},
				],
				thisDeviceEnabled: true,
				version: 1,
			}),
		);
		const asked: Array<number | undefined> = [];
		const pushes: Array<MediaServer> = [];
		const taken: Array<{
			controllerName: string;
			id: string;
		}> = [];
		const unassigned: Array<string> = [];
		let cancelled = 0;
		const store = new PlayersStore({
			controllerId: () => THIS_PHONE.controllerId,
			createClient: () => ({
				driver: () => {
					throw new Error('watching does not take the player over');
				},
				hello: () => settled(hello()),
				mediaServer: (_token: string, body: MediaServer) => {
					pushes.push(body);
					return settled({
						version: 2,
					});
				},
				...pairsWithCode(),
				state: () =>
					settled({
						...snapshot({}),
						sourceHealth: {
							mediaServerUsers: [],
						},
					}),
			}),
			createStatusClient: () => ({
				state: (_token, since) => {
					asked.push(since);
					const next = answers.shift();
					if (next !== undefined) {
						return next();
					}
					return Object.assign(new Promise<never>(() => {}), {
						cancel: () => {
							cancelled += 1;
						},
					});
				},
			}),
			crypto: pairingCrypto(SPEAKER.token),
			provisioning: {
				mint: () => Promise.resolve(CREDENTIAL),
				userId: () => options.userId ?? 'user-1',
			},
			store: keyValueStore,
			wait: options.retries ? () => Promise.resolve() : () => new Promise<void>(() => {}),
		});
		await store.ensureLoaded();
		let notifications = 0;
		store.subscribe(() => {
			notifications += 1;
		});
		store.onUnassigned((id) => unassigned.push(id));
		store.onTaken((id, controllerName) =>
			taken.push({
				controllerName,
				id,
			}),
		);

		const stop = store.watchStatus();
		await settle();

		return {
			asked,
			cancelled: () => cancelled,
			notifications: () => notifications,
			pushes,
			setEnabled: (enabled: boolean) => store.setEnabled(SPEAKER.id, enabled),
			speaker: () => store.enabledSpeakers()[0],
			stop,
			taken,
			unassigned,
			watchAgain: () => store.watchStatus(),
		};
	}

	function snapshot(member: Partial<Member>, version = 3): StateSnapshot {
		return {
			group: DEFAULT_PLAYER_GROUP,
			leader: SPEAKER.id,
			members: [
				{
					assigned: true,
					enabled: true,
					id: SPEAKER.id,
					name: SPEAKER.name,
					state: PlayerStates.idle,
					tier: PlayerTiers.tight,
					...member,
				},
			],
			playback: {
				isPlaying: false,
				loopMode: 'none',
				positionAtMs: 0,
				positionMs: 0,
			},
			queue: {
				trackIndex: 0,
				tracks: [],
			},
			version,
		};
	}

	function settle(): Promise<void> {
		return new Promise((resolve) => setTimeout(resolve, 0));
	}

	it('shows what the speaker reports for itself', async () => {
		const { speaker } = await watching([
			answered(
				200,
				snapshot({
					assigned: true,
					state: 'playing',
				}),
			),
		]);

		expect(speaker().state).toBe(PlayerStates.playing);
		expect(speaker().assigned).toBe(true);
		expect(speaker().reachable).toBe(true);
	});

	it('asks only for what changed since the version it last saw', async () => {
		const { asked } = await watching([
			answered(200, snapshot({}, 7)),
			answered(304),
		]);

		expect(asked).toEqual([
			undefined,
			7,
			7,
		]);
	});

	it('marks a speaker unreachable when it does not answer', async () => {
		const { speaker } = await watching([
			unanswered(),
		]);

		expect(speaker().reachable).toBe(false);
	});

	it('stops asking a speaker that refuses, leaving its status as it was', async () => {
		const problem: Problem = {
			code: 'unsupported_api_version',
			status: 400,
			title: 'Unsupported',
		};
		const { asked, speaker } = await watching([
			answered(400, problem),
		]);

		expect(asked.length).toBe(1);
		expect(speaker().reachable).toBe(true);
		expect(speaker().assigned).toBeNull();
		expect(speaker().paired).toBe(true);
	});

	it('marks a speaker that refuses this phone not paired, and stops asking it', async () => {
		const problem: Problem = {
			code: 'invalid_token',
			status: 401,
			title: 'Invalid token',
		};
		const { asked, speaker } = await watching([
			answered(401, problem),
		]);

		expect(asked.length).toBe(1);
		expect(speaker().paired).toBe(false);
	});

	it("keeps a speaker paired when it refuses this phone's clock, and stops asking it", async () => {
		const problem: Problem = {
			code: 'stale_request',
			status: 401,
			title: 'Stale request',
		};
		const { asked, speaker } = await watching([
			answered(401, problem),
		]);

		expect(asked.length).toBe(1);
		expect(speaker().paired).toBe(true);
	});

	it('marks a speaker paired again once it answers this phone', async () => {
		const problem: Problem = {
			code: 'invalid_token',
			status: 401,
			title: 'Invalid token',
		};
		const answers = [
			answered(401, problem),
		];
		const { speaker, stop, watchAgain } = await watching(answers);

		stop();
		answers.push(answered(200, snapshot({})));
		watchAgain();
		await settle();

		expect(speaker().paired).toBe(true);
	});

	it('shows the source a member is joined to', async () => {
		const { speaker } = await watching([
			answered(
				200,
				snapshot({
					source: LOUNGE_SOURCE,
				}),
			),
		]);

		expect(speaker().source).toEqual(LOUNGE_SOURCE);
	});

	it('shows no source once the member leaves it', async () => {
		const { speaker } = await watching([
			answered(
				200,
				snapshot(
					{
						source: LOUNGE_SOURCE,
					},
					3,
				),
			),
			answered(200, snapshot({}, 4)),
		]);

		expect(speaker().source).toBeNull();
	});

	it('does not tell subscribers again for the same source', async () => {
		const { notifications } = await watching([
			answered(
				200,
				snapshot(
					{
						source: LOUNGE_SOURCE,
					},
					3,
				),
			),
			answered(
				200,
				snapshot(
					{
						source: {
							...LOUNGE_SOURCE,
						},
					},
					4,
				),
			),
		]);

		expect(notifications()).toBe(1);
	});

	it('tells subscribers when audio from the source starts arriving', async () => {
		const { notifications, speaker } = await watching([
			answered(
				200,
				snapshot(
					{
						source: {
							...LOUNGE_SOURCE,
							receiving: false,
						},
					},
					3,
				),
			),
			answered(
				200,
				snapshot(
					{
						source: LOUNGE_SOURCE,
					},
					4,
				),
			),
		]);

		expect(notifications()).toBe(2);
		expect(speaker().source?.receiving).toBe(true);
	});

	it('shows the controller driving a speaker', async () => {
		const { speaker } = await watching([
			answered(
				200,
				snapshot({
					driver: PHONE_DRIVER,
				}),
			),
		]);

		expect(speaker().driver).toEqual(PHONE_DRIVER);
	});

	it('does not tell subscribers again for the same driver', async () => {
		const { notifications } = await watching([
			answered(
				200,
				snapshot(
					{
						driver: PHONE_DRIVER,
					},
					3,
				),
			),
			answered(
				200,
				snapshot(
					{
						driver: {
							...PHONE_DRIVER,
						},
					},
					4,
				),
			),
		]);

		expect(notifications()).toBe(1);
	});

	it('tells listeners when another controller drives a speaker that is on', async () => {
		const { taken } = await watching([
			answered(
				200,
				snapshot({
					driver: PHONE_DRIVER,
				}),
			),
		]);

		expect(taken).toEqual([
			{
				controllerName: PHONE_DRIVER.controllerName,
				id: SPEAKER.id,
			},
		]);
	});

	it('says nothing while this phone drives a speaker', async () => {
		const { taken } = await watching([
			answered(
				200,
				snapshot({
					driver: THIS_PHONE,
				}),
			),
		]);

		expect(taken).toEqual([]);
	});

	it('says nothing about a speaker switched off while its poll was out', async () => {
		const poll = held();
		const { setEnabled, taken } = await watching([
			poll.answer,
		]);

		setEnabled(false);
		poll.release(
			snapshot({
				driver: PHONE_DRIVER,
			}),
		);
		await settle();

		expect(taken).toEqual([]);
	});

	it('does not heal a speaker another controller took over', async () => {
		const { pushes, unassigned } = await watching([
			answered(
				200,
				snapshot({
					assigned: false,
					driver: PHONE_DRIVER,
				}),
			),
		]);

		expect(unassigned).toEqual([]);
		expect(pushes).toEqual([]);
	});

	it('only tells subscribers when the status changed', async () => {
		const { notifications } = await watching([
			answered(
				200,
				snapshot(
					{
						state: 'playing',
					},
					3,
				),
			),
			answered(
				200,
				snapshot(
					{
						state: 'playing',
					},
					4,
				),
			),
		]);

		expect(notifications()).toBe(1);
	});

	it('cancels the poll in flight and asks nothing more once stopped', async () => {
		const { asked, cancelled, stop } = await watching([]);

		stop();
		await settle();

		expect(cancelled()).toBe(1);
		expect(asked.length).toBe(1);
	});

	it('asks nothing of a speaker that is off', async () => {
		const { asked } = await watching([], {
			enabled: false,
		});

		expect(asked).toStrictEqual([]);
	});

	it('starts asking a speaker once it is switched on', async () => {
		const { asked, setEnabled } = await watching([], {
			enabled: false,
		});

		setEnabled(true);
		await settle();

		expect(asked).toStrictEqual([
			undefined,
		]);
	});

	it('asks nothing of a speaker switched on once the tab has closed', async () => {
		const { asked, setEnabled, stop } = await watching([], {
			enabled: false,
		});

		stop();
		setEnabled(true);
		await settle();

		expect(asked).toStrictEqual([]);
	});

	it('stops asking a speaker at its next answer once it is switched off', async () => {
		const poll = held();
		const { asked, setEnabled } = await watching([
			poll.answer,
		]);

		setEnabled(false);
		poll.release(snapshot({}));
		await settle();

		expect(asked).toStrictEqual([
			undefined,
		]);
	});

	it('keeps one poll going when a speaker is switched off and on again', async () => {
		const poll = held();
		const { asked, setEnabled } = await watching([
			poll.answer,
		]);

		setEnabled(false);
		setEnabled(true);
		poll.release(snapshot({}, 7));
		await settle();

		expect(asked).toStrictEqual([
			undefined,
			7,
		]);
	});

	it('heals a switched-on speaker that has not been given its job, and gives it its credential back', async () => {
		const { pushes, unassigned } = await watching([
			answered(
				200,
				snapshot({
					assigned: false,
				}),
			),
		]);

		expect(unassigned).toEqual([
			SPEAKER.id,
		]);
		expect(pushes).toEqual([
			CREDENTIAL,
		]);
	});

	it('does not heal a speaker again when it says the same again', async () => {
		const { pushes, unassigned } = await watching([
			answered(
				200,
				snapshot(
					{
						assigned: false,
					},
					3,
				),
			),
			answered(
				200,
				snapshot(
					{
						assigned: false,
					},
					4,
				),
			),
		]);

		expect(unassigned).toEqual([
			SPEAKER.id,
		]);
		expect(pushes).toEqual([
			CREDENTIAL,
		]);
	});

	it('heals a speaker that had its job once it says it has lost it', async () => {
		const { unassigned } = await watching([
			answered(
				200,
				snapshot(
					{
						assigned: true,
					},
					3,
				),
			),
			answered(
				200,
				snapshot(
					{
						assigned: false,
					},
					4,
				),
			),
		]);

		expect(unassigned).toEqual([
			SPEAKER.id,
		]);
	});

	it('does not heal a speaker switched off while its poll was out', async () => {
		const poll = held();
		const { pushes, setEnabled, unassigned } = await watching([
			poll.answer,
		]);

		setEnabled(false);
		poll.release(
			snapshot({
				assigned: false,
			}),
		);
		await settle();

		expect(unassigned).toEqual([]);
		expect(pushes).toEqual([]);
	});

	it('reads a speaker afresh once it has been unreachable', async () => {
		const { asked, unassigned } = await watching(
			[
				answered(
					200,
					snapshot(
						{
							assigned: false,
						},
						3,
					),
				),
				unanswered(),
				answered(
					200,
					snapshot(
						{
							assigned: false,
						},
						1,
					),
				),
			],
			{
				retries: true,
			},
		);

		expect(asked).toEqual([
			undefined,
			3,
			undefined,
			1,
		]);
		expect(unassigned).toEqual([
			SPEAKER.id,
			SPEAKER.id,
		]);
	});

	it('reads every speaker afresh each time the tab opens', async () => {
		const answers = [
			answered(
				200,
				snapshot({
					assigned: false,
				}),
			),
		];
		const { stop, unassigned, watchAgain } = await watching(answers);

		stop();
		answers.push(
			answered(
				200,
				snapshot({
					assigned: false,
				}),
			),
		);
		watchAgain();
		await settle();

		expect(unassigned).toEqual([
			SPEAKER.id,
			SPEAKER.id,
		]);
	});

	it('heals a speaker without pushing a credential while offline', async () => {
		const { pushes, unassigned } = await watching(
			[
				answered(
					200,
					snapshot({
						assigned: false,
					}),
				),
			],
			{
				userId: '',
			},
		);

		expect(unassigned).toEqual([
			SPEAKER.id,
		]);
		expect(pushes).toEqual([]);
	});
});

function hello(overrides: Partial<Hello> = {}): Hello {
	return {
		apiVersions: [
			1,
		],
		id: '0123456789abcdef',
		name: 'Kitchen',
		tier: 'tight',
		v: 1,
		version: '0.1.0',
		...overrides,
	};
}

function ids(store: PlayersStore): Array<string> {
	return store.sections().flatMap((section) => section.players.map((player) => player.id));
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

async function savedOrder(store: KeyValueStore): Promise<Array<string>> {
	const parsed = JSON.parse(await store.fetchString(PLAYERS_ORDER_KEY)) as {
		order: Array<string>;
	};
	return parsed.order;
}

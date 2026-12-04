import { describe, expect, it } from 'bun:test';
import { InMemoryKeyValueStore, type KeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import {
	addController,
	CONTROLLERS_KEY,
	forgetController,
	formatCode,
	loadPairing,
	MAX_CONTROLLERS,
	PAIRING_KEY,
	type PairedController,
	resetPairing,
} from './Pairing';
import type { RandomBytes } from './Random';

const CONTROLLER: PairedController = {
	controllerId: 'c1',
	controllerName: 'Phone',
	pairedAt: 1756857600000,
	token: 'a3f1c85da3f1c85da3f1c85da3f1c85da3f1c85da3f1c85da3f1c85da3f1c85d',
};

function counting(start = 0): RandomBytes {
	let next = start;
	return (count) => Uint8Array.from({ length: count }, () => next++ & 0xff);
}

describe('loadPairing', () => {
	it('generates an 8 digit code when none is stored', async () => {
		const pairing = await loadPairing(new InMemoryKeyValueStore(), counting());

		expect(pairing.code).toMatch(/^\d{8}$/);
	});

	it('stores the code as bare digits so a credentials file needs no parsing', async () => {
		const store = new InMemoryKeyValueStore();

		const pairing = await loadPairing(store, counting());

		expect(await store.fetchString(PAIRING_KEY)).toBe(pairing.code);
	});

	it('persists the generated code so it survives a restart', async () => {
		const store = new InMemoryKeyValueStore();

		const first = await loadPairing(store, counting());
		const second = await loadPairing(store, counting(3));

		expect(second.code).toBe(first.code);
	});

	it('accepts a stored code surrounded by whitespace', async () => {
		const store = new InMemoryKeyValueStore();
		await store.storeString(PAIRING_KEY, ' 12345678\n');

		expect((await loadPairing(store, counting())).code).toBe('12345678');
	});

	it('starts with no paired controllers', async () => {
		expect((await loadPairing(new InMemoryKeyValueStore(), counting())).controllers).toEqual([]);
	});

	it('does not write a controllers file it has nothing to put in', async () => {
		const store = new InMemoryKeyValueStore();

		await loadPairing(store, counting());

		expect(await store.exists(CONTROLLERS_KEY)).toBe(false);
	});

	it('reads controllers from their own key', async () => {
		const store = new InMemoryKeyValueStore();
		await store.storeString(PAIRING_KEY, '12345678');
		await store.storeString(CONTROLLERS_KEY, JSON.stringify([CONTROLLER]));

		expect((await loadPairing(store, counting())).controllers).toEqual([CONTROLLER]);
	});

	it('replaces a stored code that is not 8 digits', async () => {
		const store = new InMemoryKeyValueStore();
		await store.storeString(PAIRING_KEY, '123');

		expect((await loadPairing(store, counting())).code).toMatch(/^\d{8}$/);
	});

	it('keeps the code readable when the controllers file is corrupt', async () => {
		const store = new InMemoryKeyValueStore();
		await store.storeString(PAIRING_KEY, '12345678');
		await store.storeString(CONTROLLERS_KEY, 'not json');

		const pairing = await loadPairing(store, counting());

		expect(pairing.code).toBe('12345678');
		expect(pairing.controllers).toEqual([]);
	});

	it('rejects when the code cannot be persisted', async () => {
		const store: KeyValueStore = {
			fetchString: () => Promise.reject(new Error('missing key')),
			storeString: () => Promise.reject(new Error('read-only file system')),
		};

		expect(loadPairing(store, counting())).rejects.toThrow();
	});
});

describe('resetPairing', () => {
	it('rotates the code', async () => {
		const store = new InMemoryKeyValueStore();
		const before = await loadPairing(store, counting());

		expect((await resetPairing(store, counting(3))).code).not.toBe(before.code);
	});

	it('persists the rotated code', async () => {
		const store = new InMemoryKeyValueStore();
		await loadPairing(store, counting());

		const reset = await resetPairing(store, counting(3));

		expect((await loadPairing(store, counting(6))).code).toBe(reset.code);
	});

	it('forgets paired controllers', async () => {
		const store = new InMemoryKeyValueStore();
		await store.storeString(CONTROLLERS_KEY, JSON.stringify([CONTROLLER]));

		expect((await resetPairing(store, counting())).controllers).toEqual([]);
	});

	it('empties the stored controllers file', async () => {
		const store = new InMemoryKeyValueStore();
		await store.storeString(CONTROLLERS_KEY, JSON.stringify([CONTROLLER]));

		await resetPairing(store, counting());

		expect(JSON.parse(await store.fetchString(CONTROLLERS_KEY))).toEqual([]);
	});
});

describe('formatCode', () => {
	it('groups the code into two blocks of four', () => {
		expect(formatCode('12345678')).toBe('1234 5678');
	});
});

describe('addController', () => {
	const TABLET = {
		controllerId: 'tablet-1',
		controllerName: 'Lounge tablet',
		token: '7c1e5a9b3d8f204617ca0be9352d8f7461a0c3d95e28b7f4016cad3928bf5e7d',
	};
	const REPAIRED_TOKEN = '0b5e2f8a41c7d39e6a0f4b8c2d5e7f9103a6c8e1f4b7d0a2c5e8f1b4d7a0c3e6';

	async function storedControllers(store: KeyValueStore): Promise<Array<PairedController>> {
		return JSON.parse(await store.fetchString(CONTROLLERS_KEY));
	}

	it('records the controller with the token it was given', async () => {
		const store = new InMemoryKeyValueStore();

		await addController(store, TABLET);

		expect(await storedControllers(store)).toEqual([{ ...TABLET, pairedAt: expect.any(Number) }]);
	});

	it('replaces the record a controller already had, so its old token dies', async () => {
		const store = new InMemoryKeyValueStore();

		await addController(store, TABLET);
		await addController(store, { ...TABLET, token: REPAIRED_TOKEN });

		expect(await storedControllers(store)).toEqual([
			{ ...TABLET, pairedAt: expect.any(Number), token: REPAIRED_TOKEN },
		]);
	});

	it('leaves the other controllers alone when one re-pairs', async () => {
		const store = new InMemoryKeyValueStore();
		await store.storeString(CONTROLLERS_KEY, JSON.stringify([CONTROLLER]));

		await addController(store, TABLET);

		expect((await storedControllers(store)).map((held) => held.controllerId)).toEqual([
			CONTROLLER.controllerId,
			TABLET.controllerId,
		]);
	});

	it('drops the oldest controller once the cap is reached', async () => {
		const store = new InMemoryKeyValueStore();
		const held = Array.from({ length: MAX_CONTROLLERS }, (_, index) => ({
			...CONTROLLER,
			controllerId: `c${index}`,
			pairedAt: index + 1,
		}));
		await store.storeString(CONTROLLERS_KEY, JSON.stringify(held));

		await addController(store, TABLET);
		const after = await storedControllers(store);

		expect(after).toHaveLength(MAX_CONTROLLERS);
		expect(after.map((one) => one.controllerId)).not.toContain('c0');
		expect(after[after.length - 1].controllerId).toBe(TABLET.controllerId);
	});
});

describe('forgetController', () => {
	const OTHER: PairedController = { ...CONTROLLER, controllerId: 'c2', controllerName: 'Tablet' };

	it('removes only the controller with that id, and returns it', async () => {
		const store = new InMemoryKeyValueStore();
		await store.storeString(CONTROLLERS_KEY, JSON.stringify([CONTROLLER, OTHER]));

		const forgotten = await forgetController(store, CONTROLLER.controllerId);

		expect(forgotten).toEqual(CONTROLLER);
		expect(JSON.parse(await store.fetchString(CONTROLLERS_KEY))).toEqual([OTHER]);
	});

	it('returns nothing and leaves the file alone for an id nobody paired under', async () => {
		const store = new InMemoryKeyValueStore();
		const stored = JSON.stringify([CONTROLLER, OTHER]);
		await store.storeString(CONTROLLERS_KEY, stored);

		expect(await forgetController(store, 'nobody')).toBeUndefined();
		expect(await store.fetchString(CONTROLLERS_KEY)).toBe(stored);
	});
});

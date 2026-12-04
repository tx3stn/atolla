import { describe, expect, it } from 'bun:test';
import { InMemoryKeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import { CONTROLLERS_KEY } from '../Pairing';
import { handlePairConfirm } from './PairConfirm';

const TOKEN = '7c1e5a9b3d8f204617ca0be9352d8f7461a0c3d95e28b7f4016cad3928bf5e7d';

describe('handlePairConfirm', () => {
	it('keeps the controller with the token both sides derived', async () => {
		const secrets = new InMemoryKeyValueStore();

		const answer = await handlePairConfirm(
			{ secrets },
			JSON.stringify({ controllerId: 'c1', controllerName: 'Lounge tablet', token: TOKEN }),
		);

		expect(answer).toEqual({ body: '', status: 204 });
		expect(JSON.parse(await secrets.fetchString(CONTROLLERS_KEY))).toEqual([
			{
				controllerId: 'c1',
				controllerName: 'Lounge tablet',
				pairedAt: expect.any(Number),
				token: TOKEN,
			},
		]);
	});
});

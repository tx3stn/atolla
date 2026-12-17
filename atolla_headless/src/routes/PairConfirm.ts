import { getLogger } from 'atolla_core/src/services/Logger';
import type { KeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import type { Answer } from '../Http';
import { addController, type PairedController } from '../Pairing';

export interface PairConfirmDeps {
	pairingStore: KeyValueStore;
}

const log = getLogger('pair');

export async function handlePairConfirm(deps: PairConfirmDeps, body: string): Promise<Answer> {
	const controller = JSON.parse(body) as Omit<PairedController, 'pairedAt'>;

	await addController(deps.pairingStore, controller);

	log.info('paired', {
		controllerId: controller.controllerId,
	});

	return {
		body: '',
		status: 204,
	};
}

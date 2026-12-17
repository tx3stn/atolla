import { pairController } from 'atolla_sync/src/api/ControllerPairing';
import type { Hello } from 'atolla_sync/src/api/generated';
import type { PlayerClient } from 'atolla_sync/src/api/PlayerClient';
import { controllerCrypto } from './controller-crypto';

const CONTROLLER = {
	controllerId: 'phone-1',
	controllerName: 'pixel 8',
};

export async function pairedToken(
	client: PlayerClient,
	code: string,
	controller = CONTROLLER,
): Promise<string> {
	const hello = await client.hello();
	const outcome = await pairController(client, controllerCrypto, {
		...controller,
		code,
		playerId: (hello.json as Hello).id,
	});

	if (outcome.kind !== 'paired') {
		throw new Error(`expected to pair, got ${JSON.stringify(outcome)}`);
	}

	return outcome.token;
}

import type { Driver } from 'atolla_sync/src/api/generated';
import type { Answer } from '../Http';
import type { PlayerDriver } from '../state/PlayerDriver';

export interface DriverDeps {
	driver: Pick<PlayerDriver, 'set'>;
}

export async function handleDriver(deps: DriverDeps, body: string): Promise<Answer> {
	const { controllerId, controllerName } = JSON.parse(body) as Driver;

	deps.driver.set({
		controllerId,
		controllerName,
	});

	return {
		body: '',
		status: 204,
	};
}

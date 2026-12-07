import type { Driver } from 'atolla_sync/src/api/generated';
import type { StateVersion } from './StateVersion';

export interface PlayerDriver {
	get: () => Driver | null;
	set: (driver: Driver) => void;
}

export function makePlayerDriver(version: Pick<StateVersion, 'bump'>): PlayerDriver {
	let current: Driver | null = null;

	return {
		get: () => current,
		set: (driver) => {
			current = driver;
			version.bump();
		},
	};
}

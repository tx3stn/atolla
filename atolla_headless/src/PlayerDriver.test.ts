import { describe, expect, it } from 'bun:test';
import { makePlayerDriver } from './PlayerDriver';
import { makeStateVersion } from './StateVersion';

const PHONE = { controllerId: 'phone-1', controllerName: 'pixel 8' };

describe('makePlayerDriver', () => {
	it('starts with nobody driving', () => {
		expect(makePlayerDriver(makeStateVersion()).get()).toBeNull();
	});

	it('names the controller it was told drives, and moves the version for anyone waiting on it', () => {
		const version = makeStateVersion();
		const driver = makePlayerDriver(version);
		const before = version.current;

		driver.set(PHONE);

		expect(driver.get()).toEqual(PHONE);
		expect(version.current).toBeGreaterThan(before);
	});
});

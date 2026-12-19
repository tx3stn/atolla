import { describe, expect, it } from 'bun:test';
import { IntegrationErrors } from '../IntegrationErrors';
import { OfflineAtollaStatsTransport } from './Offline';

describe('OfflineAtollaStatsTransport', () => {
	it('refuses a play so it stays queued', () => {
		expect(
			new OfflineAtollaStatsTransport().submitListen({
				line: 'line-1',
				playedAtMs: 1765195415000,
				playedMs: 215000,
				trackId: 'track-1',
			}),
		).rejects.toBe(IntegrationErrors.OFFLINE);
	});
});

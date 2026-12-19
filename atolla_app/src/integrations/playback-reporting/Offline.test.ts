import { describe, expect, it } from 'bun:test';
import { IntegrationErrors } from '../IntegrationErrors';
import { OfflinePlaybackReportingTransport } from './Offline';

describe('OfflinePlaybackReportingTransport', () => {
	it('refuses a play so it stays queued', () => {
		expect(
			new OfflinePlaybackReportingTransport().reportPlay(
				'track-1',
				'2026-12-01T10:15:30.123Z',
				184,
			),
		).rejects.toBe(IntegrationErrors.OFFLINE);
	});
});

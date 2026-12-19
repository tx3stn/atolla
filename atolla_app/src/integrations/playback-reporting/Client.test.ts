import { describe, expect, it, spyOn } from 'bun:test';
import type { HttpHeaders, HttpTransport } from 'atolla_sync/src/api/Transport';
import { IntegrationErrors } from '../IntegrationErrors';
import { PlaybackReportingClient } from './Client';

const serverUrl = 'http://jellyfin.local:8096';
const authHeader =
	'MediaBrowser Client="atolla", Device="Kitchen", DeviceId="atolla-0001", Version="1.0.0", Token="token-1"';
const play = {
	date: '2026-12-01T10:15:30.123Z',
	itemId: 'track-1',
	playDurationSeconds: 184,
};

interface Call {
	body: string;
	headers?: HttpHeaders;
	url: string;
}

describe('PlaybackReportingClient', () => {
	describe('reportPlays', () => {
		it('posts the plays to the plugin with the jellyfin auth header', async () => {
			const { calls, transport } = answering(200, '[{"Status":"Added"}]');

			await client(transport).reportPlays([
				play,
			]);

			expect(calls).toEqual([
				{
					body: '[{"Date":"2026-12-01T10:15:30.123Z","ItemId":"track-1","PlayDuration":184}]',
					headers: {
						Accept: 'application/json',
						Authorization: authHeader,
						'Content-Type': 'application/json',
					},
					url: 'http://jellyfin.local:8096/user_usage_stats/offline_activity',
				},
			]);
		});

		it('answers with one result per play in the order sent', async () => {
			const { transport } = answering(
				200,
				'[{"Status":"Added"},{"Status":"Skipped","Message":"Already reported"},{"Status":"Error","Message":"Item not found : track3"}]',
			);

			const results = await client(transport).reportPlays([
				play,
				{
					...play,
					itemId: 'track-2',
				},
				{
					...play,
					itemId: 'track-3',
				},
			]);

			expect(results).toEqual([
				{
					status: 'Added',
				},
				{
					message: 'Already reported',
					status: 'Skipped',
				},
				{
					message: 'Item not found : track3',
					status: 'Error',
				},
			]);
		});

		it('says the plugin is missing on a 404', () => {
			const { transport } = answering(404, '');

			expect(
				client(transport).reportPlays([
					play,
				]),
			).rejects.toBe(IntegrationErrors.PLUGIN_MISSING);
		});

		it('says the token was refused on a 401', () => {
			const { transport } = answering(401, '');

			expect(
				client(transport).reportPlays([
					play,
				]),
			).rejects.toBe(IntegrationErrors.UNAUTHORIZED);
		});

		it('says the request failed on any other error status', () => {
			const { transport } = answering(500, '');

			expect(
				client(transport).reportPlays([
					play,
				]),
			).rejects.toEqual(IntegrationErrors.REQUEST_FAILED.withDetail('500'));
		});

		it('says it is the wrong service when the answer is not json', () => {
			const { transport } = answering(200, '<html>router login</html>');

			expect(
				client(transport).reportPlays([
					play,
				]),
			).rejects.toBe(IntegrationErrors.WRONG_SERVICE);
		});

		it('says the server is unreachable when the request fails', () => {
			const transport = failing(new Error('connection refused'));

			expect(
				client(transport).reportPlays([
					play,
				]),
			).rejects.toEqual(IntegrationErrors.UNREACHABLE.withDetail('Error: connection refused'));
		});

		it('passes a timeout through as it arrives', () => {
			const transport = failing(IntegrationErrors.TIMED_OUT);

			expect(
				client(transport).reportPlays([
					play,
				]),
			).rejects.toBe(IntegrationErrors.TIMED_OUT);
		});
	});

	describe('reportPlay', () => {
		it('reports the play with its date and duration', async () => {
			const { calls, transport } = answering(200, '[{"Status":"Added"}]');

			await client(transport).reportPlay('track-1', '2026-12-01T10:15:30.123Z', 184);

			expect(calls.map((call) => call.body)).toEqual([
				'[{"Date":"2026-12-01T10:15:30.123Z","ItemId":"track-1","PlayDuration":184}]',
			]);
		});

		it('lets a play the plugin already has go through quietly', async () => {
			const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
			try {
				const { transport } = answering(200, '[{"Status":"Skipped","Message":"Already reported"}]');

				await client(transport).reportPlay('track-1', '2026-12-01T10:15:30.123Z', 184);

				expect(warnSpy).not.toHaveBeenCalled();
			} finally {
				warnSpy.mockRestore();
			}
		});

		it('logs a play the plugin refused and lets it go through', async () => {
			const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
			try {
				const { transport } = answering(
					200,
					'[{"Status":"Error","Message":"Item not found : track1"}]',
				);

				await client(transport).reportPlay('track-1', '2026-12-01T10:15:30.123Z', 184);

				expect(warnSpy).toHaveBeenCalled();
			} finally {
				warnSpy.mockRestore();
			}
		});

		it('logs a missing plugin and lets the play go through', async () => {
			const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
			try {
				const { transport } = answering(404, '');

				await client(transport).reportPlay('track-1', '2026-12-01T10:15:30.123Z', 184);

				expect(warnSpy).toHaveBeenCalled();
			} finally {
				warnSpy.mockRestore();
			}
		});

		it('fails on anything else so the play stays queued', async () => {
			const { transport } = answering(500, '');

			await expect(
				client(transport).reportPlay('track-1', '2026-12-01T10:15:30.123Z', 184),
			).rejects.toEqual(IntegrationErrors.REQUEST_FAILED.withDetail('500'));
		});
	});
});

function answering(statusCode: number, body: string) {
	const calls: Array<Call> = [];
	const transport: HttpTransport = {
		get: () => Promise.reject(new Error('unused')),
		post: (url, requestBody, headers) => {
			calls.push({
				body: new TextDecoder().decode(requestBody),
				headers,
				url,
			});
			return Promise.resolve({
				body: new TextEncoder().encode(body),
				headers: {},
				statusCode,
			});
		},
		put: () => Promise.reject(new Error('unused')),
	};

	return {
		calls,
		transport,
	};
}

function failing(error: unknown): HttpTransport {
	return {
		get: () => Promise.reject(error),
		post: () => Promise.reject(error),
		put: () => Promise.reject(error),
	};
}

function client(transport: HttpTransport): PlaybackReportingClient {
	return new PlaybackReportingClient(transport, serverUrl, authHeader);
}

import { describe, expect, it } from 'bun:test';
import type { HttpHeaders, HttpTransport } from 'atolla_sync/src/api/Transport';
import { IntegrationErrors } from '../IntegrationErrors';
import { AtollaStatsClient } from './Client';
import type { Listen } from './generated';

const baseUrl = 'http://stats.local:9199';
const listen: Listen = {
	listened_at: 1765195200,
	track_metadata: {
		artist_name: 'Test Artist',
		track_name: 'Test Track',
	},
};

interface Call {
	body?: string;
	headers?: HttpHeaders;
	method: 'get' | 'post';
	url: string;
}

describe('AtollaStatsClient', () => {
	describe('submitListen', () => {
		it('posts the listen as a single listen with the device token', async () => {
			const { calls, transport } = answering(200, '{"status":"ok"}');

			await new AtollaStatsClient(transport, baseUrl, 'token-1').submitListen(listen);

			expect(calls).toEqual([
				{
					body: '{"listen_type":"single","payload":[{"listened_at":1765195200,"track_metadata":{"artist_name":"Test Artist","track_name":"Test Track"}}]}',
					headers: {
						Accept: 'application/json',
						Authorization: 'Token token-1',
						'Content-Type': 'application/json',
					},
					method: 'post',
					url: 'http://stats.local:9199/listenbrainz/1/submit-listens',
				},
			]);
		});

		it('resolves when the server accepts the listen', () => {
			const { transport } = answering(200, '{"status":"ok"}');

			expect(
				new AtollaStatsClient(transport, baseUrl, 'token-1').submitListen(listen),
			).resolves.toBeUndefined();
		});

		it('says the listen was rejected with the reason atolla-stats gave on a 400', () => {
			const { transport } = answering(
				400,
				'{"code":400,"error":"field track_metadata.artist_name is empty.","listen_index":0}',
			);

			expect(
				new AtollaStatsClient(transport, baseUrl, 'token-1').submitListen(listen),
			).rejects.toEqual(
				IntegrationErrors.REJECTED.withDetail('field track_metadata.artist_name is empty.'),
			);
		});

		it('says the request failed on a 400 that is not from atolla-stats', () => {
			const { transport } = answering(400, '<html>bad request</html>');

			expect(
				new AtollaStatsClient(transport, baseUrl, 'token-1').submitListen(listen),
			).rejects.toEqual(IntegrationErrors.REQUEST_FAILED.withDetail('400'));
		});

		it('says the token was refused on a 401', () => {
			const { transport } = answering(401, '{"code":401,"error":"Invalid authorization token."}');

			expect(
				new AtollaStatsClient(transport, baseUrl, 'revoked').submitListen(listen),
			).rejects.toBe(IntegrationErrors.UNAUTHORIZED);
		});

		it('says the request failed on any other error status', () => {
			const { transport } = answering(500, '');

			expect(
				new AtollaStatsClient(transport, baseUrl, 'token-1').submitListen(listen),
			).rejects.toEqual(IntegrationErrors.REQUEST_FAILED.withDetail('500'));
		});

		it('says it is the wrong service when the answer is not json', () => {
			const { transport } = answering(200, '<html>router login</html>');

			expect(
				new AtollaStatsClient(transport, baseUrl, 'token-1').submitListen(listen),
			).rejects.toBe(IntegrationErrors.WRONG_SERVICE);
		});

		it('says it is the wrong service when the answer does not accept the listen', () => {
			const { transport } = answering(200, '{"message":"welcome"}');

			expect(
				new AtollaStatsClient(transport, baseUrl, 'token-1').submitListen(listen),
			).rejects.toBe(IntegrationErrors.WRONG_SERVICE);
		});

		it('says the server is unreachable when the request fails', () => {
			const transport = failing(new Error('connection refused'));

			expect(
				new AtollaStatsClient(transport, baseUrl, 'token-1').submitListen(listen),
			).rejects.toEqual(IntegrationErrors.UNREACHABLE.withDetail('Error: connection refused'));
		});

		it('passes a timeout through as it arrives', () => {
			const transport = failing(IntegrationErrors.TIMED_OUT);

			expect(
				new AtollaStatsClient(transport, baseUrl, 'token-1').submitListen(listen),
			).rejects.toBe(IntegrationErrors.TIMED_OUT);
		});
	});

	describe('validateToken', () => {
		it('asks the server whether the device token is valid', async () => {
			const { calls, transport } = answering(
				200,
				'{"code":200,"message":"Token valid.","valid":true,"user_name":"kitchen"}',
			);

			await new AtollaStatsClient(transport, baseUrl, 'token-1').validateToken();

			expect(calls).toEqual([
				{
					headers: {
						Accept: 'application/json',
						Authorization: 'Token token-1',
					},
					method: 'get',
					url: 'http://stats.local:9199/listenbrainz/1/validate-token',
				},
			]);
		});

		it('answers with what the server said about the token', async () => {
			const { transport } = answering(200, '{"code":200,"message":"Token invalid.","valid":false}');

			const answer = await new AtollaStatsClient(transport, baseUrl, 'unknown').validateToken();

			expect(answer).toEqual({
				code: 200,
				message: 'Token invalid.',
				valid: false,
			});
		});
	});
});

function answering(statusCode: number, body: string) {
	const calls: Array<Call> = [];
	const response = {
		body: new TextEncoder().encode(body),
		headers: {},
		statusCode,
	};

	const transport: HttpTransport = {
		get: (url, headers) => {
			calls.push({
				headers,
				method: 'get',
				url,
			});
			return Promise.resolve(response);
		},
		post: (url, requestBody, headers) => {
			calls.push({
				body: new TextDecoder().decode(requestBody),
				headers,
				method: 'post',
				url,
			});
			return Promise.resolve(response);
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

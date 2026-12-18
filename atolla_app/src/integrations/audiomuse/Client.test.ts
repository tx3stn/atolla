import { describe, expect, it } from 'bun:test';
import type { HttpHeaders, HttpResponse, HttpTransport } from 'atolla_sync/src/api/Transport';
import { IntegrationErrors } from '../IntegrationErrors';
import { AudioMuseClient } from './Client';

interface Call {
	body?: unknown;
	headers?: HttpHeaders;
	url: string;
}

function answering(statusCode: number, body: string) {
	const calls: Array<Call> = [];
	const response: HttpResponse = {
		body: new TextEncoder().encode(body),
		headers: {},
		statusCode,
	};
	const transport: HttpTransport = {
		get: (url, headers) => {
			calls.push({
				headers,
				url,
			});
			return Promise.resolve(response);
		},
		post: (url, sent, headers) => {
			calls.push({
				body: JSON.parse(new TextDecoder().decode(sent)),
				headers,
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

describe('AudioMuseClient', () => {
	describe('forYouMix', () => {
		it('asks the server for a mix for the signed-in user, up to the limit, without a jellyfin token', async () => {
			const { calls, transport } = answering(200, '[]');

			await new AudioMuseClient(
				transport,
				'http://audiomuse.local:8000',
				'token-1',
				() => 'user-1',
			).forYouMix(200);

			expect(calls).toEqual([
				{
					body: {
						jellyfin_user_identifier: 'user-1',
						n: 200,
					},
					headers: {
						Accept: 'application/json',
						Authorization: 'Bearer token-1',
						'Content-Type': 'application/json',
					},
					url: 'http://audiomuse.local:8000/api/sonic_fingerprint/generate',
				},
			]);
		});

		it('answers with the track ids in the order the server sent them', async () => {
			const { transport } = answering(
				200,
				'[{"album":"The Spiritual Sound","author":"Agriculture","distance":0,"item_id":"seed-1","title":"My Garden"},{"album":"The Spiritual Sound","author":"Agriculture","distance":0.12,"item_id":"near-1","title":"Flea"}]',
			);

			const ids = await new AudioMuseClient(
				transport,
				'http://audiomuse.local:8000',
				'token-1',
				() => 'user-1',
			).forYouMix(200);

			expect(ids).toEqual([
				'seed-1',
				'near-1',
			]);
		});

		it('says the request failed when the server cannot build the mix', async () => {
			const { transport } = answering(
				400,
				'{"error":"Could not resolve Jellyfin user \'user-1\'."}',
			);

			await expect(
				new AudioMuseClient(
					transport,
					'http://audiomuse.local:8000',
					'token-1',
					() => 'user-1',
				).forYouMix(200),
			).rejects.toEqual(IntegrationErrors.REQUEST_FAILED.withDetail('400'));
		});
	});

	describe('searchDescription', () => {
		it('asks the server for tracks that sound like the description, up to the limit', async () => {
			const { calls, transport } = answering(200, '{"count":0,"query":"calm piano","results":[]}');

			await new AudioMuseClient(
				transport,
				'http://audiomuse.local:8000',
				'token-1',
				() => 'user-1',
			).searchDescription('calm piano', 200);

			expect(calls).toEqual([
				{
					body: {
						limit: 200,
						query: 'calm piano',
					},
					headers: {
						Accept: 'application/json',
						Authorization: 'Bearer token-1',
						'Content-Type': 'application/json',
					},
					url: 'http://audiomuse.local:8000/api/clap/search',
				},
			]);
		});

		it('answers with the matches the server sent', async () => {
			const { transport } = answering(
				200,
				'{"count":1,"query":"calm piano","results":[{"album":"The Spiritual Sound","author":"Agriculture","item_id":"track-1","similarity":0.62,"title":"Serenity"}]}',
			);

			const matches = await new AudioMuseClient(
				transport,
				'http://audiomuse.local:8000',
				'token-1',
				() => 'user-1',
			).searchDescription('calm piano', 200);

			expect(
				matches.map((match) => [
					match.item_id,
					match.similarity,
				]),
			).toEqual([
				[
					'track-1',
					0.62,
				],
			]);
		});

		it('says the request failed when descriptive search is turned off', async () => {
			const { transport } = answering(
				400,
				'{"error":"CLAP text search is disabled.","results":[]}',
			);

			await expect(
				new AudioMuseClient(
					transport,
					'http://audiomuse.local:8000',
					'token-1',
					() => 'user-1',
				).searchDescription('calm piano', 200),
			).rejects.toEqual(IntegrationErrors.REQUEST_FAILED.withDetail('400'));
		});
	});

	describe('searchLyrics', () => {
		it('asks the server for lyrics matching the text, up to the limit', async () => {
			const { calls, transport } = answering(200, '{"count":0,"query":"hold on","results":[]}');

			await new AudioMuseClient(
				transport,
				'http://audiomuse.local:8000',
				'token-1',
				() => 'user-1',
			).searchLyrics('hold on', 10);

			expect(calls).toEqual([
				{
					body: {
						limit: 10,
						query: 'hold on',
					},
					headers: {
						Accept: 'application/json',
						Authorization: 'Bearer token-1',
						'Content-Type': 'application/json',
					},
					url: 'http://audiomuse.local:8000/api/lyrics/search/text',
				},
			]);
		});

		it('answers with the matches the server sent', async () => {
			const { transport } = answering(
				200,
				'{"count":1,"query":"hold on","results":[{"album":"Menos el Oso","author":"Minus the Bear","item_id":"track-1","similarity":0.71,"title":"Hooray"}]}',
			);

			const matches = await new AudioMuseClient(
				transport,
				'http://audiomuse.local:8000',
				'token-1',
				() => 'user-1',
			).searchLyrics('hold on', 10);

			expect(
				matches.map((match) => [
					match.item_id,
					match.similarity,
				]),
			).toEqual([
				[
					'track-1',
					0.71,
				],
			]);
		});

		it('answers with no matches when the server finds no lyrics', async () => {
			const { transport } = answering(404, '{"error":"No lyrics found.","results":[]}');

			const matches = await new AudioMuseClient(
				transport,
				'http://audiomuse.local:8000',
				'token-1',
				() => 'user-1',
			).searchLyrics('hold on', 10);

			expect(matches).toEqual([]);
		});

		it('says the request failed when lyrics search is turned off', async () => {
			const { transport } = answering(400, '{"error":"Lyrics search is disabled.","results":[]}');

			await expect(
				new AudioMuseClient(
					transport,
					'http://audiomuse.local:8000',
					'token-1',
					() => 'user-1',
				).searchLyrics('hold on', 10),
			).rejects.toEqual(IntegrationErrors.REQUEST_FAILED.withDetail('400'));
		});
	});

	describe('version', () => {
		it('asks the server for its version with the token', async () => {
			const { calls, transport } = answering(200, '{"app_version":"v1.0.0"}');

			await new AudioMuseClient(
				transport,
				'http://audiomuse.local:8000',
				'token-1',
				() => 'user-1',
			).version();

			expect(calls).toEqual([
				{
					headers: {
						Accept: 'application/json',
						Authorization: 'Bearer token-1',
					},
					url: 'http://audiomuse.local:8000/api/version',
				},
			]);
		});

		it('answers with the version the server sent', async () => {
			const { transport } = answering(200, '{"app_version":"v1.0.0"}');

			const version = await new AudioMuseClient(
				transport,
				'http://audiomuse.local:8000',
				'token-1',
				() => 'user-1',
			).version();

			expect(version.app_version).toBe('v1.0.0');
		});

		it('says the token was refused on a 401', async () => {
			const { transport } = answering(401, '{"error":"Unauthorized"}');

			await expect(
				new AudioMuseClient(
					transport,
					'http://audiomuse.local:8000',
					'wrong',
					() => 'user-1',
				).version(),
			).rejects.toBe(IntegrationErrors.UNAUTHORIZED);
		});

		it('says the request failed on any other error status', async () => {
			const { transport } = answering(403, '{"error":"Setup required"}');

			await expect(
				new AudioMuseClient(
					transport,
					'http://audiomuse.local:8000',
					'token-1',
					() => 'user-1',
				).version(),
			).rejects.toEqual(IntegrationErrors.REQUEST_FAILED.withDetail('403'));
		});

		it('says it is the wrong service when the answer is not json', async () => {
			const { transport } = answering(200, '<html>router login</html>');

			await expect(
				new AudioMuseClient(
					transport,
					'http://audiomuse.local:8000',
					'token-1',
					() => 'user-1',
				).version(),
			).rejects.toBe(IntegrationErrors.WRONG_SERVICE);
		});

		it('says the server is unreachable when the request fails', async () => {
			const transport = failing(new Error('connection refused'));

			await expect(
				new AudioMuseClient(
					transport,
					'http://audiomuse.local:8000',
					'token-1',
					() => 'user-1',
				).version(),
			).rejects.toEqual(IntegrationErrors.UNREACHABLE.withDetail('Error: connection refused'));
		});

		it('passes a timeout through as it arrives', async () => {
			const transport = failing(IntegrationErrors.TIMED_OUT);

			await expect(
				new AudioMuseClient(
					transport,
					'http://audiomuse.local:8000',
					'token-1',
					() => 'user-1',
				).version(),
			).rejects.toBe(IntegrationErrors.TIMED_OUT);
		});
	});
});

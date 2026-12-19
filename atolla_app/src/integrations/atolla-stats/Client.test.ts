import { describe, expect, it, spyOn } from 'bun:test';
import { version } from 'atolla_core/src/version';
import type { PendingScrobble, PlayDetails } from 'atolla_player/src/services/ScrobbleService';
import type { HttpHeaders, HttpTransport } from 'atolla_sync/src/api/Transport';
import { IntegrationErrors } from '../IntegrationErrors';
import { AtollaStatsClient } from './Client';

const baseUrl = 'http://stats.local:9199';

const details: PlayDetails = {
	albumArtistIds: [
		'album-artist-1',
	],
	albumId: 'album-1',
	albumName: 'Test Album',
	artistIds: [
		'artist-1',
		'artist-2',
	],
	artistNames: [
		'Test Artist',
		'Guest Artist',
	],
	durationSeconds: 215,
	genres: [
		'rock',
	],
	musicBrainz: {
		artist: '4d5e6f7a-8b9c-4d0e-1f2a-3b4c5d6e7f8a',
		recording: '0f4b7c2e-1a3d-4e5f-8a9b-0c1d2e3f4a5b',
		release: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
		releaseGroup: '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e',
		track: '3c4d5e6f-7a8b-4c9d-0e1f-2a3b4c5d6e7f',
	},
	playlistId: 'playlist-1',
	serverId: 'server-1',
	trackId: 'track-1',
	trackName: 'Test Track',
};

const play: PendingScrobble = {
	details,
	line: 'line-1',
	playedAtMs: 1765195415000,
	playedMs: 215000,
	trackId: 'track-1',
};

interface Call {
	body?: string;
	headers?: HttpHeaders;
	method: 'get' | 'post';
	url: string;
}

describe('AtollaStatsClient', () => {
	describe('submitListen', () => {
		it('posts the play as a single listen with the device token', async () => {
			const { calls, transport } = answering(200, '{"status":"ok"}');

			await client(transport).submitListen(play);

			expect(
				calls.map((call) => ({
					headers: call.headers,
					listenType: JSON.parse(call.body ?? '{}').listen_type,
					method: call.method,
					url: call.url,
				})),
			).toEqual([
				{
					headers: {
						Accept: 'application/json',
						Authorization: 'Token token-1',
						'Content-Type': 'application/json',
					},
					listenType: 'single',
					method: 'post',
					url: 'http://stats.local:9199/listenbrainz/1/submit-listens',
				},
			]);
		});

		it('sends the play as a listen with everything atolla knows about it', async () => {
			const { calls, transport } = answering(200, '{"status":"ok"}');

			await client(transport).submitListen(play);

			expect(listensIn(calls)).toEqual([
				{
					listened_at: 1765195200,
					track_metadata: {
						additional_info: {
							artist_mbids: [
								'4d5e6f7a-8b9c-4d0e-1f2a-3b4c5d6e7f8a',
							],
							duration: 215,
							duration_played_ms: 215000,
							media_server: 'jellyfin',
							media_server_album_artist_ids: [
								'album-artist-1',
							],
							media_server_album_id: 'album-1',
							media_server_artist_ids: [
								'artist-1',
								'artist-2',
							],
							media_server_id: 'server-1',
							media_server_item_id: 'track-1',
							media_server_playlist_id: 'playlist-1',
							recording_mbid: '0f4b7c2e-1a3d-4e5f-8a9b-0c1d2e3f4a5b',
							release_group_mbid: '2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e',
							release_mbid: '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
							submission_client: 'atolla',
							submission_client_version: version,
							tags: [
								'rock',
							],
							track_mbid: '3c4d5e6f-7a8b-4c9d-0e1f-2a3b4c5d6e7f',
						},
						artist_name: 'Test Artist, Guest Artist',
						release_name: 'Test Album',
						track_name: 'Test Track',
					},
				},
			]);
		});

		it('leaves out what the play does not have', async () => {
			const { calls, transport } = answering(200, '{"status":"ok"}');

			await client(transport).submitListen({
				...play,
				details: {
					albumName: '',
					artistNames: [
						'Test Artist',
					],
					durationSeconds: 215,
					genres: [],
					serverId: '',
					trackId: 'track-1',
					trackName: 'Test Track',
				},
			});

			expect(listensIn(calls)).toEqual([
				{
					listened_at: 1765195200,
					track_metadata: {
						additional_info: {
							duration: 215,
							duration_played_ms: 215000,
							media_server: 'jellyfin',
							media_server_item_id: 'track-1',
							submission_client: 'atolla',
							submission_client_version: version,
						},
						artist_name: 'Test Artist',
						track_name: 'Test Track',
					},
				},
			]);
		});

		it('sends a duration below one second as one second', async () => {
			const { calls, transport } = answering(200, '{"status":"ok"}');

			await client(transport).submitListen({
				...play,
				details: {
					...details,
					durationSeconds: 0,
				},
			});

			expect(listensIn(calls)).toMatchObject([
				{
					track_metadata: {
						additional_info: {
							duration: 1,
						},
					},
				},
			]);
		});

		it('sends at most 50 tags and none longer than 64 characters', async () => {
			const { calls, transport } = answering(200, '{"status":"ok"}');
			const genres = Array.from(
				{
					length: 60,
				},
				(_, index) => `genre ${index}`,
			);

			await client(transport).submitListen({
				...play,
				details: {
					...details,
					genres: [
						'g'.repeat(65),
						...genres,
					],
				},
			});

			expect(listensIn(calls)).toMatchObject([
				{
					track_metadata: {
						additional_info: {
							tags: genres.slice(0, 50),
						},
					},
				},
			]);
		});

		it('skips a play with no details without contacting the server', async () => {
			const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
			try {
				const { calls, transport } = answering(200, '{"status":"ok"}');

				await client(transport).submitListen({
					...play,
					details: undefined,
				});

				expect(calls).toEqual([]);
			} finally {
				warnSpy.mockRestore();
			}
		});

		it('resolves when the server accepts the listen', () => {
			const { transport } = answering(200, '{"status":"ok"}');

			expect(client(transport).submitListen(play)).resolves.toBeUndefined();
		});

		it('logs a listen atolla-stats rejected and lets it go', async () => {
			const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
			try {
				const { transport } = answering(
					400,
					'{"code":400,"error":"Value for key listened_at is too high."}',
				);

				await client(transport).submitListen(play);

				expect(warnSpy).toHaveBeenCalled();
			} finally {
				warnSpy.mockRestore();
			}
		});

		it('says the request failed on a 400 that is not from atolla-stats', () => {
			const { transport } = answering(400, '<html>bad request</html>');

			expect(client(transport).submitListen(play)).rejects.toEqual(
				IntegrationErrors.REQUEST_FAILED.withDetail('400'),
			);
		});

		it('keeps the play queued when the token is refused', () => {
			const { transport } = answering(401, '{"code":401,"error":"Invalid authorization token."}');

			expect(client(transport).submitListen(play)).rejects.toBe(IntegrationErrors.UNAUTHORIZED);
		});

		it('says the token was refused', async () => {
			const { transport } = answering(401, '{"code":401,"error":"Invalid authorization token."}');
			let refused = 0;

			await client(transport, () => {
				refused += 1;
			})
				.submitListen(play)
				.catch(() => {});

			expect(refused).toBe(1);
		});

		it('says the request failed on any other error status', () => {
			const { transport } = answering(500, '');

			expect(client(transport).submitListen(play)).rejects.toEqual(
				IntegrationErrors.REQUEST_FAILED.withDetail('500'),
			);
		});

		it('says it is the wrong service when the answer is not json', () => {
			const { transport } = answering(200, '<html>router login</html>');

			expect(client(transport).submitListen(play)).rejects.toBe(IntegrationErrors.WRONG_SERVICE);
		});

		it('says it is the wrong service when the answer does not accept the listen', () => {
			const { transport } = answering(200, '{"message":"welcome"}');

			expect(client(transport).submitListen(play)).rejects.toBe(IntegrationErrors.WRONG_SERVICE);
		});

		it('says the server is unreachable when the request fails', () => {
			const transport = failing(new Error('connection refused'));

			expect(client(transport).submitListen(play)).rejects.toEqual(
				IntegrationErrors.UNREACHABLE.withDetail('Error: connection refused'),
			);
		});

		it('passes a timeout through as it arrives', () => {
			const transport = failing(IntegrationErrors.TIMED_OUT);

			expect(client(transport).submitListen(play)).rejects.toBe(IntegrationErrors.TIMED_OUT);
		});
	});

	describe('validateToken', () => {
		it('asks the server whether the device token is valid', async () => {
			const { calls, transport } = answering(
				200,
				'{"code":200,"message":"Token valid.","valid":true,"user_name":"kitchen"}',
			);

			await client(transport).validateToken();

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

			const answer = await client(transport).validateToken();

			expect(answer).toEqual({
				code: 200,
				message: 'Token invalid.',
				valid: false,
			});
		});

		it('leaves a refused token to whoever is connecting', async () => {
			const { transport } = answering(401, '{"code":401,"error":"Invalid authorization token."}');
			let refused = 0;

			await client(transport, () => {
				refused += 1;
			})
				.validateToken()
				.catch(() => {});

			expect(refused).toBe(0);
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

function client(transport: HttpTransport, onUnauthorized = () => {}): AtollaStatsClient {
	return new AtollaStatsClient(transport, baseUrl, 'token-1', onUnauthorized);
}

function failing(error: unknown): HttpTransport {
	return {
		get: () => Promise.reject(error),
		post: () => Promise.reject(error),
		put: () => Promise.reject(error),
	};
}

function listensIn(calls: Array<Call>): Array<unknown> {
	return calls.map((call) => JSON.parse(call.body ?? '{}').payload[0]);
}

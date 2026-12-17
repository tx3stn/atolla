import { describe, expect, it, spyOn } from 'bun:test';
import Strings from 'atolla_app/src/Strings';
import { InMemoryKeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import { version } from 'atolla_core/src/version';
import type { PendingScrobble, PlayDetails } from 'atolla_player/src/services/ScrobbleService';
import type { HttpTransport } from 'atolla_sync/src/api/Transport';
import { IntegrationErrors } from '../IntegrationErrors';
import { AtollaStatsClient } from './Client';
import { AtollaStatsConnection } from './Connection';

const valid = '{"code":200,"message":"Token valid.","valid":true,"user_name":"kitchen"}';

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

async function connectedTo(
	transport: HttpTransport,
	options: {
		isLive?: () => boolean;
		toasts?: Array<string>;
	} = {},
) {
	const atollaStats = connection(transport, new InMemoryKeyValueStore(), options);
	await atollaStats.connect('http://stats.local:9199', 'token-1');
	return atollaStats;
}

describe('AtollaStatsConnection', () => {
	describe('connect', () => {
		it('is connected once the server says the token is valid', async () => {
			const { transport } = server(valid);
			const atollaStats = connection(transport);

			await atollaStats.connect('http://stats.local:9199', 'token-1');

			expect(atollaStats.connected()).toEqual({
				token: 'token-1',
				url: 'http://stats.local:9199',
			});
		});

		it('adds https and drops a trailing slash from the address', async () => {
			const { transport, urls } = server(valid);
			const atollaStats = connection(transport);

			await atollaStats.connect(' stats.local:9199/ ', 'token-1');

			expect(urls).toEqual([
				'https://stats.local:9199/listenbrainz/1/validate-token',
			]);
			expect(atollaStats.connected()?.url).toBe('https://stats.local:9199');
		});

		it('trims the token', async () => {
			const { authorizations, transport } = server(valid);
			const atollaStats = connection(transport);

			await atollaStats.connect('http://stats.local:9199', ' token-1 \n');

			expect(authorizations).toEqual([
				'Token token-1',
			]);
			expect(atollaStats.connected()?.token).toBe('token-1');
		});

		it('keeps nothing when the server says the token is not valid', async () => {
			const { transport } = server('{"code":200,"message":"Token invalid.","valid":false}');
			const store = new InMemoryKeyValueStore();
			const atollaStats = connection(transport, store);

			expect(atollaStats.connect('http://stats.local:9199', 'unknown')).rejects.toBe(
				IntegrationErrors.UNAUTHORIZED,
			);
			expect(atollaStats.connected()).toBeNull();
			expect(await store.exists('connection')).toBe(false);
		});

		it('keeps nothing when the answer does not say the token is valid', async () => {
			const { transport } = server('{"status":"ok"}');
			const store = new InMemoryKeyValueStore();
			const atollaStats = connection(transport, store);

			expect(atollaStats.connect('http://stats.local:9199', 'token-1')).rejects.toBe(
				IntegrationErrors.UNAUTHORIZED,
			);
			expect(atollaStats.connected()).toBeNull();
			expect(await store.exists('connection')).toBe(false);
		});

		it('tells its listeners', async () => {
			const { transport } = server(valid);
			const atollaStats = connection(transport);
			let heard = 0;
			atollaStats.subscribe(() => {
				heard += 1;
			});

			await atollaStats.connect('http://stats.local:9199', 'token-1');

			expect(heard).toBe(1);
		});
	});

	describe('disconnect', () => {
		it('forgets the token and keeps the address', async () => {
			const { transport } = server(valid);
			const atollaStats = connection(transport);
			await atollaStats.connect('http://stats.local:9199', 'token-1');

			await atollaStats.disconnect();

			expect(atollaStats.connected()).toBeNull();
			expect(atollaStats.savedUrl()).toBe('http://stats.local:9199');
		});

		it('tells its listeners', async () => {
			const { transport } = server(valid);
			const atollaStats = connection(transport);
			await atollaStats.connect('http://stats.local:9199', 'token-1');
			let heard = 0;
			atollaStats.subscribe(() => {
				heard += 1;
			});

			await atollaStats.disconnect();

			expect(heard).toBe(1);
		});
	});

	describe('load', () => {
		it('restores a saved connection', async () => {
			const { transport } = server(valid);
			const store = new InMemoryKeyValueStore();
			await connection(transport, store).connect('http://stats.local:9199', 'token-1');
			const restored = connection(transport, store);

			await restored.load();

			expect(restored.connected()).toEqual({
				token: 'token-1',
				url: 'http://stats.local:9199',
			});
		});

		it('restores the address without the token after a disconnect', async () => {
			const { transport } = server(valid);
			const store = new InMemoryKeyValueStore();
			const first = connection(transport, store);
			await first.connect('http://stats.local:9199', 'token-1');
			await first.disconnect();
			const restored = connection(transport, store);

			await restored.load();

			expect(restored.connected()).toBeNull();
			expect(restored.savedUrl()).toBe('http://stats.local:9199');
		});

		it('is not connected when nothing was saved', async () => {
			const { transport } = server(valid);
			const atollaStats = connection(transport);

			await atollaStats.load();

			expect(atollaStats.connected()).toBeNull();
			expect(atollaStats.savedUrl()).toBe('');
		});
	});

	describe('submitListen', () => {
		it('sends nothing while disconnected', async () => {
			const { listens, transport } = listening();

			await connection(transport).submitListen(play);

			expect(listens).toEqual([]);
		});

		it('sends the play as a listen with everything atolla knows about it', async () => {
			const { listens, transport } = listening();
			const atollaStats = await connectedTo(transport);

			await atollaStats.submitListen(play);

			expect(listens).toEqual([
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
			const { listens, transport } = listening();
			const atollaStats = await connectedTo(transport);

			await atollaStats.submitListen({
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

			expect(listens).toEqual([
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
			const { listens, transport } = listening();
			const atollaStats = await connectedTo(transport);

			await atollaStats.submitListen({
				...play,
				details: {
					...details,
					durationSeconds: 0,
				},
			});

			expect(listens).toMatchObject([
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
			const { listens, transport } = listening();
			const atollaStats = await connectedTo(transport);
			const genres = Array.from(
				{
					length: 60,
				},
				(_, index) => `genre ${index}`,
			);

			await atollaStats.submitListen({
				...play,
				details: {
					...details,
					genres: [
						'g'.repeat(65),
						...genres,
					],
				},
			});

			expect(listens).toMatchObject([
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
				const { listens, transport } = listening();
				const atollaStats = await connectedTo(transport);

				await atollaStats.submitListen({
					...play,
					details: undefined,
				});

				expect(listens).toEqual([]);
			} finally {
				warnSpy.mockRestore();
			}
		});

		it('refuses in offline mode without contacting the server', async () => {
			const { listens, transport } = listening();
			const atollaStats = await connectedTo(transport, {
				isLive: () => false,
			});

			expect(atollaStats.submitListen(play)).rejects.toBe(IntegrationErrors.OFFLINE);
			expect(listens).toEqual([]);
		});

		it('lets a listen atolla-stats rejected go', async () => {
			const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
			try {
				const { transport } = listening(
					400,
					'{"code":400,"error":"Value for key listened_at is too high."}',
				);
				const atollaStats = await connectedTo(transport);

				expect(atollaStats.submitListen(play)).resolves.toBeUndefined();
			} finally {
				warnSpy.mockRestore();
			}
		});

		it('keeps the play queued when the token is refused', async () => {
			const { transport } = listening(401, '{"code":401,"error":"Invalid authorization token."}');
			const atollaStats = await connectedTo(transport);

			expect(atollaStats.submitListen(play)).rejects.toBe(IntegrationErrors.UNAUTHORIZED);
		});

		it('says the token was refused once', async () => {
			const { transport } = listening(401, '{"code":401,"error":"Invalid authorization token."}');
			const toasts: Array<string> = [];
			const atollaStats = await connectedTo(transport, {
				toasts,
			});

			await atollaStats.submitListen(play).catch(() => {});
			await atollaStats.submitListen(play).catch(() => {});

			expect(toasts).toEqual([
				Strings.errorsAtollaStatsTokenRevoked(),
			]);
		});

		it('says the token was refused again after reconnecting', async () => {
			const { transport } = listening(401, '{"code":401,"error":"Invalid authorization token."}');
			const toasts: Array<string> = [];
			const atollaStats = await connectedTo(transport, {
				toasts,
			});

			await atollaStats.submitListen(play).catch(() => {});
			await atollaStats.connect('http://stats.local:9199', 'token-2');
			await atollaStats.submitListen(play).catch(() => {});

			expect(toasts).toEqual([
				Strings.errorsAtollaStatsTokenRevoked(),
				Strings.errorsAtollaStatsTokenRevoked(),
			]);
		});

		it('keeps the play queued on any other failure', async () => {
			const { transport } = listening(500, '');
			const atollaStats = await connectedTo(transport);

			expect(atollaStats.submitListen(play)).rejects.toEqual(
				IntegrationErrors.REQUEST_FAILED.withDetail('500'),
			);
		});
	});
});

function connection(
	transport: HttpTransport,
	store = new InMemoryKeyValueStore(),
	options: {
		isLive?: () => boolean;
		toasts?: Array<string>;
	} = {},
) {
	return new AtollaStatsConnection({
		createClient: (url, token) => new AtollaStatsClient(transport, url, token),
		isLive: options.isLive ?? (() => true),
		showToast: (message) => options.toasts?.push(message),
		store,
	});
}

function listening(statusCode = 200, body = '{"status":"ok"}') {
	const listens: Array<unknown> = [];
	const answer = (code: number, text: string) =>
		Promise.resolve({
			body: new TextEncoder().encode(text),
			headers: {},
			statusCode: code,
		});
	const transport: HttpTransport = {
		get: () => answer(200, valid),
		post: (_url, requestBody) => {
			listens.push(JSON.parse(new TextDecoder().decode(requestBody)).payload[0]);
			return answer(statusCode, body);
		},
		put: () => Promise.reject(new Error('unused')),
	};

	return {
		listens,
		transport,
	};
}

function server(body: string) {
	const authorizations: Array<string | undefined> = [];
	const urls: Array<string> = [];
	const transport: HttpTransport = {
		get: (url, headers) => {
			urls.push(url);
			authorizations.push(headers?.Authorization);
			return Promise.resolve({
				body: new TextEncoder().encode(body),
				headers: {},
				statusCode: 200,
			});
		},
		post: () => Promise.reject(new Error('unused')),
		put: () => Promise.reject(new Error('unused')),
	};

	return {
		authorizations,
		transport,
		urls,
	};
}

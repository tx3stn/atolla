import { getLogger } from 'atolla_core/src/services/Logger';
import { isErrorConst } from 'atolla_core/src/utils/Errors';
import { version } from 'atolla_core/src/version';
import type { PendingScrobble, PlayDetails } from 'atolla_player/src/services/ScrobbleService';
import type { HttpResponse, HttpTransport, PendingRequest } from 'atolla_sync/src/api/Transport';
import { IntegrationErrors } from '../IntegrationErrors';
import type {
	Listen,
	ListenBrainzError,
	SubmitListensRequest,
	SubmitListensResponse,
	ValidateTokenResponse,
} from './generated';
import type { AtollaStatsTransport } from './Transport';

const MAX_TAGS = 50;
const MAX_TAG_LENGTH = 64;

const log = getLogger('atolla-stats');

export class AtollaStatsClient implements AtollaStatsTransport {
	constructor(
		private readonly transport: HttpTransport,
		private readonly baseUrl: string,
		private readonly token: string,
		private readonly onUnauthorized: () => void,
	) {}

	async submitListen(entry: PendingScrobble): Promise<void> {
		// TODO: remove once no queue can still hold a line written before plays carried their details
		if (!entry.details) {
			log.warn('listen not sent, the play has no details', {
				playedAtMs: entry.playedAtMs,
				trackId: entry.trackId,
			});

			return;
		}

		const body: SubmitListensRequest = {
			listen_type: 'single',
			payload: [
				listenFrom(entry, entry.details),
			],
		};
		let answer: SubmitListensResponse;
		try {
			answer = await this.request<SubmitListensResponse>(() =>
				this.transport.post(
					`${this.baseUrl}/listenbrainz/1/submit-listens`,
					new TextEncoder().encode(JSON.stringify(body)),
					{
						Accept: 'application/json',
						Authorization: `Token ${this.token}`,
						'Content-Type': 'application/json',
					},
				),
			);
		} catch (error) {
			if (isErrorConst(error) && error.err === IntegrationErrors.REJECTED.err) {
				log.warn('listen rejected', {
					error: error.detail,
					playedAtMs: entry.playedAtMs,
					trackId: entry.trackId,
				});

				return;
			}
			if (error === IntegrationErrors.UNAUTHORIZED) {
				this.onUnauthorized();
			}

			throw error;
		}

		if (answer?.status !== 'ok') {
			throw IntegrationErrors.WRONG_SERVICE;
		}
	}

	validateToken(): Promise<ValidateTokenResponse> {
		return this.request<ValidateTokenResponse>(() =>
			this.transport.get(`${this.baseUrl}/listenbrainz/1/validate-token`, {
				Accept: 'application/json',
				Authorization: `Token ${this.token}`,
			}),
		);
	}

	private async request<T>(send: () => PendingRequest<HttpResponse>): Promise<T> {
		let response: HttpResponse;
		try {
			response = await send();
		} catch (error) {
			if (isErrorConst(error)) {
				throw error;
			}

			throw IntegrationErrors.UNREACHABLE.withDetail(String(error));
		}

		if (response.statusCode === 400) {
			const rejection = readJson<Partial<ListenBrainzError> | null>(response.body);
			if (typeof rejection?.error === 'string') {
				throw IntegrationErrors.REJECTED.withDetail(rejection.error);
			}
		}

		if (response.statusCode === 401) {
			throw IntegrationErrors.UNAUTHORIZED;
		}

		if (response.statusCode < 200 || response.statusCode >= 300) {
			throw IntegrationErrors.REQUEST_FAILED.withDetail(String(response.statusCode));
		}

		const answer = readJson<T>(response.body);
		if (answer === undefined) {
			throw IntegrationErrors.WRONG_SERVICE;
		}

		return answer;
	}
}

function listenFrom(entry: PendingScrobble, details: PlayDetails): Listen {
	const musicBrainz = details.musicBrainz;
	return {
		listened_at: Math.floor((entry.playedAtMs - entry.playedMs) / 1000),
		track_metadata: {
			additional_info: {
				artist_mbids: musicBrainz?.artist
					? [
							musicBrainz.artist,
						]
					: undefined,
				duration: Math.max(1, details.durationSeconds),
				duration_played_ms: entry.playedMs,
				media_server: 'jellyfin',
				media_server_album_artist_ids: nonEmpty(details.albumArtistIds),
				media_server_album_id: details.albumId || undefined,
				media_server_artist_ids: nonEmpty(details.artistIds),
				media_server_id: details.serverId || undefined,
				media_server_item_id: details.trackId,
				media_server_playlist_id: details.playlistId || undefined,
				recording_mbid: musicBrainz?.recording,
				release_group_mbid: musicBrainz?.releaseGroup,
				release_mbid: musicBrainz?.release,
				submission_client: 'atolla',
				submission_client_version: version,
				tags: nonEmpty(
					details.genres?.filter((genre) => genre.length <= MAX_TAG_LENGTH).slice(0, MAX_TAGS),
				),
				track_mbid: musicBrainz?.track,
			},
			artist_name: details.artistNames?.join(', ') ?? '',
			release_name: details.albumName || undefined,
			track_name: details.trackName,
		},
	};
}

function nonEmpty<T>(values: Array<T> | undefined): Array<T> | undefined {
	return values && values.length > 0 ? values : undefined;
}

function readJson<T>(body: Uint8Array | undefined): T | undefined {
	try {
		return JSON.parse(new TextDecoder().decode(body)) as T;
	} catch {
		return undefined;
	}
}

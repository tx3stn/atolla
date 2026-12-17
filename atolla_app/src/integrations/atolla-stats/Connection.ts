import Strings from 'atolla_app/src/Strings';
import { getLogger } from 'atolla_core/src/services/Logger';
import type { KeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import { isErrorConst } from 'atolla_core/src/utils/Errors';
import { version } from 'atolla_core/src/version';
import { normalizeServerUrl } from 'atolla_jellyfin/src/services/JellyfinAuthService';
import type { PendingScrobble, PlayDetails } from 'atolla_player/src/services/ScrobbleService';
import { IntegrationErrors } from '../IntegrationErrors';
import type { AtollaStatsClient } from './Client';
import type { Listen } from './generated';

const CONNECTION_KEY = 'connection';
const MAX_TAGS = 50;
const MAX_TAG_LENGTH = 64;

const log = getLogger('atolla-stats');

export interface AtollaStatsDetails {
	token: string;
	url: string;
}

interface AtollaStatsConnectionDeps {
	createClient: (url: string, token: string) => AtollaStatsClient;
	isLive: () => boolean;
	showToast: (message: string) => void;
	store: KeyValueStore;
}

export class AtollaStatsConnection {
	private readonly listeners = new Set<() => void>();
	private refusalShown = false;
	private token = '';
	private url = '';

	constructor(private readonly deps: AtollaStatsConnectionDeps) {}

	async connect(url: string, token: string): Promise<void> {
		const normalizedUrl = normalizeServerUrl(url);
		const trimmedToken = token.trim();
		const answer = await this.deps.createClient(normalizedUrl, trimmedToken).validateToken();
		if (answer.valid !== true) {
			throw IntegrationErrors.UNAUTHORIZED;
		}
		this.refusalShown = false;
		await this.save(normalizedUrl, trimmedToken);
	}

	connected(): AtollaStatsDetails | null {
		return this.token === ''
			? null
			: {
					token: this.token,
					url: this.url,
				};
	}

	async disconnect(): Promise<void> {
		await this.save(this.url, '');
	}

	async load(): Promise<void> {
		try {
			const saved = JSON.parse(
				await this.deps.store.fetchString(CONNECTION_KEY),
			) as AtollaStatsDetails;
			this.token = saved.token;
			this.url = saved.url;
		} catch {
			return;
		}
		this.notify();
	}

	savedUrl(): string {
		return this.url;
	}

	async submitListen(entry: PendingScrobble): Promise<void> {
		if (this.token === '') {
			return;
		}

		// TODO: remove once no queue can still hold a line written before plays carried their details
		if (!entry.details) {
			log.warn('listen not sent, the play has no details', {
				playedAtMs: entry.playedAtMs,
				trackId: entry.trackId,
			});

			return;
		}

		if (!this.deps.isLive()) {
			throw IntegrationErrors.OFFLINE;
		}

		try {
			await this.deps
				.createClient(this.url, this.token)
				.submitListen(listenFrom(entry, entry.details));
		} catch (error) {
			if (isErrorConst(error) && error.err === IntegrationErrors.REJECTED.err) {
				log.warn('listen rejected', {
					error: error.detail,
					playedAtMs: entry.playedAtMs,
					trackId: entry.trackId,
				});

				return;
			}
			if (error === IntegrationErrors.UNAUTHORIZED && !this.refusalShown) {
				this.refusalShown = true;
				this.deps.showToast(Strings.errorsAtollaStatsTokenRevoked());
			}

			throw error;
		}
	}

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	private notify(): void {
		for (const listener of [
			...this.listeners,
		]) {
			listener();
		}
	}

	private save(url: string, token: string): Promise<void> {
		this.token = token;
		this.url = url;
		this.notify();
		return this.deps.store.storeString(
			CONNECTION_KEY,
			JSON.stringify({
				token,
				url,
			}),
		);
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

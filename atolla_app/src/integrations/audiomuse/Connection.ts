import type { Track } from 'atolla_core/src/models/Track';
import type { KeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import { normalizeServerUrl } from 'atolla_jellyfin/src/services/JellyfinAuthService';
import { IntegrationErrors } from '../IntegrationErrors';
import type { AudioMuseClient } from './Client';
import { OfflineAudioMuseTransport } from './Offline';
import type { AudioMuseTransport } from './Transport';

const CONNECTION_KEY = 'connection';

export interface AudioMuseDetails {
	token: string;
	url: string;
}

interface AudioMuseConnectionDeps {
	createClient: (url: string, token: string) => AudioMuseClient;
	downloadedTracks: () => Array<Track>;
	store: KeyValueStore;
}

export class AudioMuseConnection {
	private readonly listeners = new Set<() => void>();
	private token = '';
	private url = '';

	constructor(private readonly deps: AudioMuseConnectionDeps) {}

	async connect(url: string, token: string): Promise<void> {
		const normalizedUrl = normalizeServerUrl(url);
		const trimmedToken = token.trim();
		const version = await this.deps.createClient(normalizedUrl, trimmedToken).version();
		if (typeof version?.app_version !== 'string') {
			throw IntegrationErrors.WRONG_SERVICE;
		}
		await this.save(normalizedUrl, trimmedToken);
	}

	connected(): AudioMuseDetails | null {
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
			) as AudioMuseDetails;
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

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	transport(live: boolean): AudioMuseTransport | null {
		if (this.token === '') {
			return null;
		}
		return live
			? this.deps.createClient(this.url, this.token)
			: new OfflineAudioMuseTransport(this.deps.downloadedTracks);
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

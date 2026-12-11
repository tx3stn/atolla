import type { KeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import { normalizeServerUrl } from 'atolla_jellyfin/src/services/JellyfinAuthService';
import { IntegrationErrors } from '../IntegrationErrors';
import type { AtollaStatsClient } from './Client';

const CONNECTION_KEY = 'connection';

export interface AtollaStatsDetails {
	token: string;
	url: string;
}

interface AtollaStatsConnectionDeps {
	createClient: (url: string, token: string) => AtollaStatsClient;
	store: KeyValueStore;
}

export class AtollaStatsConnection {
	private readonly listeners = new Set<() => void>();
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
		await this.save(normalizedUrl, trimmedToken);
	}

	connected(): AtollaStatsDetails | null {
		return this.token === '' ? null : { token: this.token, url: this.url };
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

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	private notify(): void {
		for (const listener of [...this.listeners]) {
			listener();
		}
	}

	private save(url: string, token: string): Promise<void> {
		this.token = token;
		this.url = url;
		this.notify();
		return this.deps.store.storeString(CONNECTION_KEY, JSON.stringify({ token, url }));
	}
}

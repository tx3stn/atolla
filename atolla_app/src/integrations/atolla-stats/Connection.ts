import Strings from 'atolla_app/src/Strings';
import type { KeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import { normalizeServerUrl } from 'atolla_jellyfin/src/services/JellyfinAuthService';
import { IntegrationErrors } from '../IntegrationErrors';
import type { AtollaStatsClient } from './Client';
import { OfflineAtollaStatsTransport } from './Offline';
import type { AtollaStatsTransport } from './Transport';

const CONNECTION_KEY = 'connection';

export interface AtollaStatsDetails {
	token: string;
	url: string;
}

interface AtollaStatsConnectionDeps {
	createClient: (url: string, token: string, onUnauthorized: () => void) => AtollaStatsClient;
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
		const answer = await this.deps
			.createClient(normalizedUrl, trimmedToken, this.handleUnauthorized)
			.validateToken();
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

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	transport(live: boolean): AtollaStatsTransport | null {
		if (this.token === '') {
			return null;
		}
		return live
			? this.deps.createClient(this.url, this.token, this.handleUnauthorized)
			: new OfflineAtollaStatsTransport();
	}

	private readonly handleUnauthorized = (): void => {
		if (this.refusalShown) {
			return;
		}
		this.refusalShown = true;
		this.deps.showToast(Strings.errorsAtollaStatsTokenRevoked());
	};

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

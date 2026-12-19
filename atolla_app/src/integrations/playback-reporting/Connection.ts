import type { KeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import type { PlaybackReportingClient } from './Client';
import { OfflinePlaybackReportingTransport } from './Offline';
import type { PlaybackReportingTransport } from './Transport';

const ENABLED_KEY = 'enabled';

interface PlaybackReportingConnectionDeps {
	createClient: () => PlaybackReportingClient;
	store: KeyValueStore;
}

export class PlaybackReportingConnection {
	private enabled = false;
	private readonly listeners = new Set<() => void>();

	constructor(private readonly deps: PlaybackReportingConnectionDeps) {}

	async connect(): Promise<void> {
		await this.deps.createClient().reportPlays([]);
		await this.save(true);
	}

	connected(): boolean {
		return this.enabled;
	}

	disconnect(): Promise<void> {
		return this.save(false);
	}

	async load(): Promise<void> {
		try {
			this.enabled = (await this.deps.store.fetchString(ENABLED_KEY)) === 'true';
		} catch {
			return;
		}
		this.notify();
	}

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	transport(live: boolean): PlaybackReportingTransport | null {
		if (!this.enabled) {
			return null;
		}
		return live ? this.deps.createClient() : new OfflinePlaybackReportingTransport();
	}

	private notify(): void {
		for (const listener of [
			...this.listeners,
		]) {
			listener();
		}
	}

	private save(enabled: boolean): Promise<void> {
		this.enabled = enabled;
		this.notify();
		return this.deps.store.storeString(ENABLED_KEY, String(enabled));
	}
}

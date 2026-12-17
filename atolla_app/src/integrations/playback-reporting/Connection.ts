import { getLogger } from 'atolla_core/src/services/Logger';
import type { KeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import { IntegrationErrors } from '../IntegrationErrors';
import type { PlaybackReportingClient } from './Client';
import type { PlayReportResult } from './Models';

const ENABLED_KEY = 'enabled';

const log = getLogger('playback-reporting');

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

	async reportPlay(
		trackId: string,
		startedAtIso: string,
		playDurationSeconds: number,
	): Promise<void> {
		if (!this.enabled) {
			return;
		}

		let results: Array<PlayReportResult>;
		try {
			results = await this.deps.createClient().reportPlays([
				{
					date: startedAtIso,
					itemId: trackId,
					playDurationSeconds,
				},
			]);
		} catch (error) {
			if (error === IntegrationErrors.PLUGIN_MISSING) {
				log.warn('play not reported, plugin missing', {
					startedAtIso,
					trackId,
				});
				return;
			}
			throw error;
		}

		const [result] = results;
		if (result?.status !== 'Added' && result?.status !== 'Skipped') {
			log.warn('play not reported', {
				message: result?.message,
				startedAtIso,
				status: result?.status,
				trackId,
			});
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

	private save(enabled: boolean): Promise<void> {
		this.enabled = enabled;
		this.notify();
		return this.deps.store.storeString(ENABLED_KEY, String(enabled));
	}
}

import type { KeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import type { LidarrTransport } from './Transport';
import { stillUpcoming, type UpcomingAlbum } from './Upcoming';

const CACHE_KEY = 'upcoming_v1';

export class UpcomingService {
	private cached: Array<UpcomingAlbum> = [];
	private loading: Promise<void> | null = null;
	private savedJson = '';

	constructor(private readonly store: KeyValueStore) {}

	albums(now: Date): Array<UpcomingAlbum> {
		return stillUpcoming(this.cached, now);
	}

	async clear(): Promise<void> {
		await this.ensureLoaded();
		this.cached = [];
		await this.store.storeString(CACHE_KEY, '[]');
		this.savedJson = '[]';
	}

	ensureLoaded(): Promise<void> {
		if (this.loading === null) {
			this.loading = this.load();
		}
		return this.loading;
	}

	async refresh(transport: LidarrTransport, now: Date): Promise<void> {
		await this.ensureLoaded();
		this.cached = await transport.upcomingAlbums(now);
		const json = JSON.stringify(this.cached);
		if (json === this.savedJson) {
			return;
		}
		await this.store.storeString(CACHE_KEY, json);
		this.savedJson = json;
	}

	private async load(): Promise<void> {
		try {
			const json = await this.store.fetchString(CACHE_KEY);
			this.cached = JSON.parse(json) as Array<UpcomingAlbum>;
			this.savedJson = json;
		} catch {
			this.cached = [];
		}
	}
}

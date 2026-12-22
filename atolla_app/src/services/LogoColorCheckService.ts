import type { KeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import type { LogoColor } from '../models/Color';

export const LOGO_COLORS_KEY = 'logo_colors_v1';

export class LogoColorCheckService {
	private readonly awaitingImage = new Set<string>();
	private readonly checking = new Set<string>();
	private colors: Record<string, LogoColor> = {};
	private enabled = true;
	private loadPromise: Promise<void> | null = null;
	private readonly requestedWhileDisabled = new Set<string>();
	private readonly subscribers = new Set<() => void>();

	constructor(
		private readonly store: KeyValueStore,
		private readonly extractColor: (identity: string) => Promise<LogoColor | null>,
	) {}

	async check(identity: string): Promise<void> {
		if (!this.enabled) {
			this.requestedWhileDisabled.add(identity);
			return;
		}

		await this.ensureLoaded();
		if (this.colors[identity] !== undefined || this.checking.has(identity)) {
			return;
		}

		this.checking.add(identity);
		const color = await this.extractColor(identity).catch(() => null);
		this.checking.delete(identity);
		if (!color) {
			this.awaitingImage.add(identity);
			return;
		}

		this.awaitingImage.delete(identity);
		this.colors = {
			...this.colors,
			[identity]: color,
		};
		this.notify();
		await this.persist();
	}

	async clearAll(): Promise<void> {
		await this.ensureLoaded();
		this.colors = {};
		this.notify();
		await this.persist();
	}

	ensureLoaded(): Promise<void> {
		if (!this.loadPromise) {
			this.loadPromise = this.load();
		}

		return this.loadPromise;
	}

	getColor(identity: string): LogoColor | undefined {
		return this.enabled ? this.colors[identity] : undefined;
	}

	handleImageCached(identity: string, category: string): Promise<void> {
		if (category !== 'artist_logo' || !this.awaitingImage.has(identity)) {
			return Promise.resolve();
		}

		return this.check(identity);
	}

	async setEnabled(enabled: boolean): Promise<void> {
		if (this.enabled === enabled) {
			return;
		}

		this.enabled = enabled;
		this.notify();
		if (!enabled) {
			return;
		}

		const requested = [
			...this.requestedWhileDisabled,
		];
		this.requestedWhileDisabled.clear();
		await Promise.all(requested.map((identity) => this.check(identity)));
	}

	subscribe(callback: () => void): () => void {
		this.subscribers.add(callback);

		return () => {
			this.subscribers.delete(callback);
		};
	}

	private async load(): Promise<void> {
		try {
			this.colors = JSON.parse(await this.store.fetchString(LOGO_COLORS_KEY)) as Record<
				string,
				LogoColor
			>;
		} catch {
			this.colors = {};
		}

		this.notify();
	}

	private notify(): void {
		for (const callback of this.subscribers) callback();
	}

	private persist(): Promise<void> {
		return this.store.storeString(LOGO_COLORS_KEY, JSON.stringify(this.colors)).catch(() => {});
	}
}

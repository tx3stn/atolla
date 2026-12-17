import type { Lyrics } from 'atolla_core/src/models/Lyrics';

const version = 'v1';
const keyPrefix = `${version}:`;
const utf8 = new TextDecoder();

export interface StoredLyrics {
	lyrics: Lyrics;
	trackId: string;
}

export interface LyricsStorage {
	clearAll(): Promise<void>;
	count(): Promise<number>;
	loadAll(): Promise<Array<StoredLyrics>>;
	loadLyrics(trackId: string): Promise<Lyrics | null | undefined>;
	saveLyrics(trackId: string, lyrics: Lyrics | null): Promise<void>;
}

export interface LyricsBackingStore {
	fetchAll(): Promise<Array<unknown> | Record<string, unknown>>;
	fetchString(key: string): Promise<string>;
	removeAll(): Promise<void>;
	storeString(key: string, value: string): Promise<void>;
}

export class LyricsStore implements LyricsStorage {
	constructor(private store: LyricsBackingStore) {}

	async clearAll(): Promise<void> {
		try {
			await this.store.removeAll();
		} catch {
			// best-effort
		}
	}

	async count(): Promise<number> {
		try {
			const all = await this.store.fetchAll();
			return Array.isArray(all) ? Math.floor(all.length / 2) : Object.keys(all).length;
		} catch {
			return 0;
		}
	}

	async loadAll(): Promise<Array<StoredLyrics>> {
		let all: Array<unknown> | Record<string, unknown>;
		try {
			all = await this.store.fetchAll();
		} catch {
			return [];
		}

		const stored: Array<StoredLyrics> = [];
		for (const [entryKey, value] of propertyListEntries(all)) {
			if (typeof entryKey !== 'string' || !entryKey.startsWith(keyPrefix)) continue;
			const json = storedText(value);
			if (json === null) continue;
			const lyrics = parseLyrics(json);
			if (lyrics) {
				stored.push({
					lyrics,
					trackId: entryKey.slice(keyPrefix.length),
				});
			}
		}

		return stored;
	}

	async loadLyrics(trackId: string): Promise<Lyrics | null | undefined> {
		let json: string;
		try {
			json = await this.store.fetchString(key(trackId));
		} catch {
			return undefined;
		}

		return parseLyrics(json);
	}

	async saveLyrics(trackId: string, lyrics: Lyrics | null): Promise<void> {
		try {
			await this.store.storeString(key(trackId), JSON.stringify(lyrics));
		} catch {
			// best-effort persistence
		}
	}
}

function key(trackId: string): string {
	return `${keyPrefix}${trackId}`;
}

function parseLyrics(json: string): Lyrics | null | undefined {
	if (!json) return undefined;

	try {
		const parsed: unknown = JSON.parse(json);
		if (parsed === null) return null;
		return isLyrics(parsed) ? parsed : undefined;
	} catch {
		return undefined;
	}
}

function storedText(value: unknown): string | null {
	if (typeof value === 'string') {
		return value;
	}
	if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
		return utf8.decode(value);
	}
	return null;
}

function propertyListEntries(all: Array<unknown> | Record<string, unknown>): Array<
	[
		unknown,
		unknown,
	]
> {
	if (!Array.isArray(all)) {
		return Object.entries(all);
	}

	const entries: Array<
		[
			unknown,
			unknown,
		]
	> = [];
	for (let index = 0; index + 1 < all.length; index += 2) {
		entries.push([
			all[index],
			all[index + 1],
		]);
	}
	return entries;
}

function isLyrics(value: unknown): value is Lyrics {
	if (typeof value !== 'object' || value === null) return false;
	const candidate = value as Partial<Lyrics>;
	return Array.isArray(candidate.lines) && typeof candidate.synced === 'boolean';
}

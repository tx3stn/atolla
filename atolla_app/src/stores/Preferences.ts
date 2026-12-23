import { DEFAULT_LANGUAGE, LANGUAGE_OPTIONS, type LanguageCode } from 'atolla_core/src/Language';
import { PersistentStore } from 'persistence/src/PersistentStore';
import { Device } from 'valdi_core/src/Device';
import { type CardSize, CardSizes, type ConnectionMode, ConnectionModes } from '../models/App';
import { deriveDetailColumns, deriveGridColumns } from '../utils/GridColumns';

export const GB = 1024 * 1024 * 1024;
export const IMAGE_CACHE_SIZE_OPTIONS = [
	1 * GB,
	2 * GB,
	3 * GB,
	5 * GB,
	0,
];
export const DEFAULT_IMAGE_CACHE_MAX_BYTES = 2 * GB;
export const CARD_SIZE_OPTIONS: ReadonlyArray<CardSize> = [
	CardSizes.regular,
	CardSizes.small,
];
export const DEFAULT_CARD_SIZE: CardSize = CardSizes.regular;
export const TRACK_CACHE_LIMIT_OPTIONS = [
	10,
	15,
	20,
	25,
	30,
	35,
];
export const DEFAULT_TRACK_CACHE_MAX_TRACKS = 20;
export const ON_THIS_DAY_LOOKAHEAD_OPTIONS = [
	1,
	3,
	5,
	7,
	10,
	14,
];
export const DEFAULT_ON_THIS_DAY_LOOKAHEAD_DAYS = 1;
export const UPCOMING_LIMIT_OPTIONS = [
	3,
	5,
	10,
];
export const DEFAULT_UPCOMING_LIMIT = 5;

const PreferenceKeys = {
	cardSize: 'card_size',
	debugLoggingEnabled: 'debug_logging_enabled',
	downloadOnWifiOnly: 'download_on_wifi_only',
	imageCacheMaxBytes: 'image_cache_max_bytes',
	includeLyricsInDownloads: 'include_lyrics_in_downloads',
	jellyfinClientDeviceId: 'jellyfin_client_device_id',
	jellyfinClientDeviceIdOverride: 'jellyfin_client_device_id_override',
	jellyfinClientDeviceName: 'jellyfin_client_device_name',
	language: 'language',
	mode: 'mode',
	navigationAnimationsEnabled: 'navigation_animations_enabled',
	onThisDayLookaheadDays: 'on_this_day_lookahead_days',
	readableLogosEnabled: 'readable_logos_enabled',
	seasonalEasterEggsEnabled: 'seasonal_easter_eggs_enabled',
	trackCacheMaxTracks: 'track_cache_max_tracks',
	upcomingLimit: 'upcoming_limit',
} as const;

const DEVICE_ID_CHUNKS = 4;
const DEVICE_ID_CHUNK_CEILING = 0x10000;
const DEVICE_ID_CHUNK_DIGITS = 4;

function generateClientDeviceId(): string {
	let id = '';
	for (let chunk = 0; chunk < DEVICE_ID_CHUNKS; chunk += 1) {
		id += Math.floor(Math.random() * DEVICE_ID_CHUNK_CEILING)
			.toString(16)
			.padStart(DEVICE_ID_CHUNK_DIGITS, '0');
	}
	return `atolla-${id}`;
}

interface PreferencesStore {
	// optional: not every backend can report key existence (some test fakes only fetch/store). When
	// it is absent hasMode() treats the mode as never stored, which is the correct fresh-install answer.
	exists?(key: string): Promise<boolean>;
	fetchString(key: string): Promise<string>;
	storeString(key: string, value: string): Promise<void>;
}

// Write-through observable cache over the persistence port: in-memory fields are the source of
// truth for synchronous reads (so components can read in onRender), setters update the field +
// notify subscribers then persist, and load() hydrates the fields once at bootstrap. The async
// get*() methods read straight from the backing store and remain for the bootstrap hydration path.
export class Preferences {
	private store: PreferencesStore;
	private listeners = new Set<() => void>();

	private _animationsEnabled = true;
	private _cardSize: CardSize = DEFAULT_CARD_SIZE;
	private _debugLoggingEnabled = false;
	private _downloadOnWifiOnly = false;
	private _hasStoredMode = false;
	private _imageCacheMaxBytes = DEFAULT_IMAGE_CACHE_MAX_BYTES;
	private _includeLyricsInDownloads = false;
	private _jellyfinClientDeviceId = '';
	private _jellyfinClientDeviceName = '';
	private _language: LanguageCode = DEFAULT_LANGUAGE;
	private _mode: ConnectionMode = ConnectionModes.offline;
	private _onThisDayLookaheadDays = DEFAULT_ON_THIS_DAY_LOOKAHEAD_DAYS;
	private _readableLogosEnabled = true;
	private _seasonalEasterEggsEnabled = true;
	private _trackCacheMaxTracks = DEFAULT_TRACK_CACHE_MAX_TRACKS;
	private _upcomingLimit = DEFAULT_UPCOMING_LIMIT;

	constructor(
		store?: PreferencesStore,
		private windowWidth: number = Device.getWindowWidth(),
	) {
		this.store = store ?? new PersistentStore('preferences');
	}

	get animationsEnabled(): boolean {
		return this._animationsEnabled;
	}

	get cardSize(): CardSize {
		return this._cardSize;
	}

	get debugLoggingEnabled(): boolean {
		return this._debugLoggingEnabled;
	}

	// derived rather than stored, like gridColumns: how many detail rows fit side by side
	get detailColumns(): number {
		return deriveDetailColumns(this.windowWidth);
	}

	get downloadOnWifiOnly(): boolean {
		return this._downloadOnWifiOnly;
	}

	// derived rather than stored: the card size fixes a target card width and the window decides how
	// many of them fit, so a wider screen shows more cards rather than the same few stretched out
	get gridColumns(): number {
		return deriveGridColumns(this.windowWidth, this._cardSize);
	}

	// Whether a connection mode has ever been persisted. Offline mode is only reachable after the
	// user has connected at least once, so a device with no stored mode has never been set up — the
	// cold-start launch decision uses this to send a fresh install to the connection screen rather
	// than into the app on the empty offline transport.
	get hasStoredMode(): boolean {
		return this._hasStoredMode;
	}

	get imageCacheMaxBytes(): number {
		return this._imageCacheMaxBytes;
	}

	get includeLyricsInDownloads(): boolean {
		return this._includeLyricsInDownloads;
	}

	get jellyfinClientDeviceId(): string {
		return this._jellyfinClientDeviceId;
	}

	get jellyfinClientDeviceName(): string {
		return this._jellyfinClientDeviceName;
	}

	get language(): LanguageCode {
		return this._language;
	}

	get mode(): ConnectionMode {
		return this._mode;
	}

	get onThisDayLookaheadDays(): number {
		return this._onThisDayLookaheadDays;
	}

	get readableLogosEnabled(): boolean {
		return this._readableLogosEnabled;
	}

	get seasonalEasterEggsEnabled(): boolean {
		return this._seasonalEasterEggsEnabled;
	}

	get trackCacheMaxTracks(): number {
		return this._trackCacheMaxTracks;
	}

	get upcomingLimit(): number {
		return this._upcomingLimit;
	}

	async getAnimationsEnabled(): Promise<boolean> {
		try {
			return (await this.store.fetchString(PreferenceKeys.navigationAnimationsEnabled)) !== 'false';
		} catch {
			return true;
		}
	}

	async getCardSize(): Promise<CardSize> {
		try {
			const value = await this.store.fetchString(PreferenceKeys.cardSize);
			if (CARD_SIZE_OPTIONS.includes(value as CardSize)) {
				return value as CardSize;
			}
			return DEFAULT_CARD_SIZE;
		} catch {
			return DEFAULT_CARD_SIZE;
		}
	}

	async getDebugLoggingEnabled(): Promise<boolean> {
		try {
			return (await this.store.fetchString(PreferenceKeys.debugLoggingEnabled)) === 'true';
		} catch {
			return false;
		}
	}

	async getDownloadOnWifiOnly(): Promise<boolean> {
		try {
			return (await this.store.fetchString(PreferenceKeys.downloadOnWifiOnly)) === 'true';
		} catch {
			return false;
		}
	}

	async getImageCacheMaxBytes(): Promise<number> {
		try {
			const value = Number(await this.store.fetchString(PreferenceKeys.imageCacheMaxBytes));
			if (IMAGE_CACHE_SIZE_OPTIONS.includes(value as (typeof IMAGE_CACHE_SIZE_OPTIONS)[number])) {
				return value;
			}
			return DEFAULT_IMAGE_CACHE_MAX_BYTES;
		} catch {
			return DEFAULT_IMAGE_CACHE_MAX_BYTES;
		}
	}

	async getIncludeLyricsInDownloads(): Promise<boolean> {
		try {
			return (await this.store.fetchString(PreferenceKeys.includeLyricsInDownloads)) === 'true';
		} catch {
			return false;
		}
	}

	async getJellyfinClientDeviceId(): Promise<string> {
		try {
			const stored = (await this.store.fetchString(PreferenceKeys.jellyfinClientDeviceId)).trim();
			if (stored.length > 0) {
				return stored;
			}
		} catch {
			// never stored, or unreadable: mint a fresh one below
		}

		const generated = generateClientDeviceId();
		try {
			await this.store.storeString(PreferenceKeys.jellyfinClientDeviceId, generated);
		} catch {
			// a device id that cannot be persisted still beats one shared with every other install,
			// even though it will differ next launch
		}
		return generated;
	}

	async getJellyfinClientDeviceName(): Promise<string> {
		try {
			if ((await this.store.exists?.(PreferenceKeys.jellyfinClientDeviceName)) ?? false) {
				return await this.store.fetchString(PreferenceKeys.jellyfinClientDeviceName);
			}

			const carried = (
				await this.store.fetchString(PreferenceKeys.jellyfinClientDeviceIdOverride)
			).trim();
			if (carried.length > 0) {
				await this.store.storeString(PreferenceKeys.jellyfinClientDeviceName, carried);
			}

			return carried;
		} catch {
			return '';
		}
	}

	async getLanguage(): Promise<LanguageCode> {
		try {
			const value = await this.store.fetchString(PreferenceKeys.language);
			if (LANGUAGE_OPTIONS.some((opt) => opt.code === value)) {
				return value as LanguageCode;
			}
			return DEFAULT_LANGUAGE;
		} catch {
			return DEFAULT_LANGUAGE;
		}
	}

	async getMode(): Promise<ConnectionMode> {
		try {
			const value = await this.store.fetchString(PreferenceKeys.mode);
			const validModes: ReadonlyArray<string> = Object.values(ConnectionModes);
			return validModes.includes(value) ? (value as ConnectionMode) : ConnectionModes.offline;
		} catch {
			return ConnectionModes.offline;
		}
	}

	async getOnThisDayLookaheadDays(): Promise<number> {
		try {
			const value = Number(await this.store.fetchString(PreferenceKeys.onThisDayLookaheadDays));
			if (
				ON_THIS_DAY_LOOKAHEAD_OPTIONS.includes(
					value as (typeof ON_THIS_DAY_LOOKAHEAD_OPTIONS)[number],
				)
			) {
				return value;
			}
			return DEFAULT_ON_THIS_DAY_LOOKAHEAD_DAYS;
		} catch {
			return DEFAULT_ON_THIS_DAY_LOOKAHEAD_DAYS;
		}
	}

	async getReadableLogosEnabled(): Promise<boolean> {
		try {
			return (await this.store.fetchString(PreferenceKeys.readableLogosEnabled)) !== 'false';
		} catch {
			return true;
		}
	}

	async getSeasonalEasterEggsEnabled(): Promise<boolean> {
		try {
			return (await this.store.fetchString(PreferenceKeys.seasonalEasterEggsEnabled)) !== 'false';
		} catch {
			return true;
		}
	}

	async getTrackCacheMaxTracks(): Promise<number> {
		try {
			const value = Number(await this.store.fetchString(PreferenceKeys.trackCacheMaxTracks));
			if (TRACK_CACHE_LIMIT_OPTIONS.includes(value as (typeof TRACK_CACHE_LIMIT_OPTIONS)[number])) {
				return value;
			}
			return DEFAULT_TRACK_CACHE_MAX_TRACKS;
		} catch {
			return DEFAULT_TRACK_CACHE_MAX_TRACKS;
		}
	}

	async getUpcomingLimit(): Promise<number> {
		try {
			const value = Number(await this.store.fetchString(PreferenceKeys.upcomingLimit));
			if (UPCOMING_LIMIT_OPTIONS.includes(value as (typeof UPCOMING_LIMIT_OPTIONS)[number])) {
				return value;
			}
			return DEFAULT_UPCOMING_LIMIT;
		} catch {
			return DEFAULT_UPCOMING_LIMIT;
		}
	}

	async hasMode(): Promise<boolean> {
		try {
			return (await this.store.exists?.(PreferenceKeys.mode)) ?? false;
		} catch {
			return false;
		}
	}

	async load(): Promise<void> {
		const [
			animationsEnabled,
			cardSize,
			debugLoggingEnabled,
			downloadOnWifiOnly,
			hasStoredMode,
			imageCacheMaxBytes,
			includeLyricsInDownloads,
			jellyfinClientDeviceId,
			jellyfinClientDeviceName,
			language,
			mode,
			onThisDayLookaheadDays,
			readableLogosEnabled,
			seasonalEasterEggsEnabled,
			trackCacheMaxTracks,
			upcomingLimit,
		] = await Promise.all([
			this.getAnimationsEnabled(),
			this.getCardSize(),
			this.getDebugLoggingEnabled(),
			this.getDownloadOnWifiOnly(),
			this.hasMode(),
			this.getImageCacheMaxBytes(),
			this.getIncludeLyricsInDownloads(),
			this.getJellyfinClientDeviceId(),
			this.getJellyfinClientDeviceName(),
			this.getLanguage(),
			this.getMode(),
			this.getOnThisDayLookaheadDays(),
			this.getReadableLogosEnabled(),
			this.getSeasonalEasterEggsEnabled(),
			this.getTrackCacheMaxTracks(),
			this.getUpcomingLimit(),
		]);
		this._animationsEnabled = animationsEnabled;
		this._cardSize = cardSize;
		this._debugLoggingEnabled = debugLoggingEnabled;
		this._downloadOnWifiOnly = downloadOnWifiOnly;
		this._hasStoredMode = hasStoredMode;
		this._imageCacheMaxBytes = imageCacheMaxBytes;
		this._includeLyricsInDownloads = includeLyricsInDownloads;
		this._jellyfinClientDeviceId = jellyfinClientDeviceId;
		this._jellyfinClientDeviceName = jellyfinClientDeviceName;
		this._language = language;
		this._mode = mode;
		this._onThisDayLookaheadDays = onThisDayLookaheadDays;
		this._readableLogosEnabled = readableLogosEnabled;
		this._seasonalEasterEggsEnabled = seasonalEasterEggsEnabled;
		this._trackCacheMaxTracks = trackCacheMaxTracks;
		this._upcomingLimit = upcomingLimit;
		this.notify();
	}

	setAnimationsEnabled(enabled: boolean): Promise<void> {
		if (this._animationsEnabled !== enabled) {
			this._animationsEnabled = enabled;
			this.notify();
		}
		return this.store.storeString(PreferenceKeys.navigationAnimationsEnabled, String(enabled));
	}

	setCardSize(size: CardSize): Promise<void> {
		if (!CARD_SIZE_OPTIONS.includes(size)) {
			return Promise.resolve();
		}
		if (this._cardSize !== size) {
			this._cardSize = size;
			this.notify();
		}
		return this.store.storeString(PreferenceKeys.cardSize, size);
	}

	setDebugLoggingEnabled(enabled: boolean): Promise<void> {
		if (this._debugLoggingEnabled !== enabled) {
			this._debugLoggingEnabled = enabled;
			this.notify();
		}
		return this.store.storeString(PreferenceKeys.debugLoggingEnabled, String(enabled));
	}

	setDownloadOnWifiOnly(enabled: boolean): Promise<void> {
		if (this._downloadOnWifiOnly !== enabled) {
			this._downloadOnWifiOnly = enabled;
			this.notify();
		}
		return this.store.storeString(PreferenceKeys.downloadOnWifiOnly, String(enabled));
	}

	setImageCacheMaxBytes(bytes: number): Promise<void> {
		if (!IMAGE_CACHE_SIZE_OPTIONS.includes(bytes as (typeof IMAGE_CACHE_SIZE_OPTIONS)[number])) {
			return Promise.resolve();
		}
		if (this._imageCacheMaxBytes !== bytes) {
			this._imageCacheMaxBytes = bytes;
			this.notify();
		}
		return this.store.storeString(PreferenceKeys.imageCacheMaxBytes, String(bytes));
	}

	setIncludeLyricsInDownloads(enabled: boolean): Promise<void> {
		if (this._includeLyricsInDownloads !== enabled) {
			this._includeLyricsInDownloads = enabled;
			this.notify();
		}
		return this.store.storeString(PreferenceKeys.includeLyricsInDownloads, String(enabled));
	}

	setJellyfinClientDeviceName(value: string): Promise<void> {
		if (this._jellyfinClientDeviceName !== value) {
			this._jellyfinClientDeviceName = value;
			this.notify();
		}
		return this.store.storeString(PreferenceKeys.jellyfinClientDeviceName, value);
	}

	setLanguage(code: LanguageCode): Promise<void> {
		if (this._language !== code) {
			this._language = code;
			this.notify();
		}
		return this.store.storeString(PreferenceKeys.language, code);
	}

	// re-selecting the current mode on a fresh install still flips hasStoredMode, which the
	// cold-start launch decision reads, so that counts as a change even when the mode matches
	setMode(mode: ConnectionMode): Promise<void> {
		if (this._mode !== mode || !this._hasStoredMode) {
			this._mode = mode;
			this._hasStoredMode = true;
			this.notify();
		}
		return this.store.storeString(PreferenceKeys.mode, mode);
	}

	setOnThisDayLookaheadDays(days: number): Promise<void> {
		if (
			!ON_THIS_DAY_LOOKAHEAD_OPTIONS.includes(
				days as (typeof ON_THIS_DAY_LOOKAHEAD_OPTIONS)[number],
			)
		) {
			return Promise.resolve();
		}
		if (this._onThisDayLookaheadDays !== days) {
			this._onThisDayLookaheadDays = days;
			this.notify();
		}
		return this.store.storeString(PreferenceKeys.onThisDayLookaheadDays, String(days));
	}

	setReadableLogosEnabled(enabled: boolean): Promise<void> {
		if (this._readableLogosEnabled !== enabled) {
			this._readableLogosEnabled = enabled;
			this.notify();
		}
		return this.store.storeString(PreferenceKeys.readableLogosEnabled, String(enabled));
	}

	setSeasonalEasterEggsEnabled(enabled: boolean): Promise<void> {
		if (this._seasonalEasterEggsEnabled !== enabled) {
			this._seasonalEasterEggsEnabled = enabled;
			this.notify();
		}
		return this.store.storeString(PreferenceKeys.seasonalEasterEggsEnabled, String(enabled));
	}

	setTrackCacheMaxTracks(count: number): Promise<void> {
		if (!TRACK_CACHE_LIMIT_OPTIONS.includes(count as (typeof TRACK_CACHE_LIMIT_OPTIONS)[number])) {
			return Promise.resolve();
		}
		if (this._trackCacheMaxTracks !== count) {
			this._trackCacheMaxTracks = count;
			this.notify();
		}
		return this.store.storeString(PreferenceKeys.trackCacheMaxTracks, String(count));
	}

	setUpcomingLimit(limit: number): Promise<void> {
		if (!UPCOMING_LIMIT_OPTIONS.includes(limit as (typeof UPCOMING_LIMIT_OPTIONS)[number])) {
			return Promise.resolve();
		}
		if (this._upcomingLimit !== limit) {
			this._upcomingLimit = limit;
			this.notify();
		}
		return this.store.storeString(PreferenceKeys.upcomingLimit, String(limit));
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
}

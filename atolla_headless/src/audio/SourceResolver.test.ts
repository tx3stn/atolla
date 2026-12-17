import { describe, expect, it } from 'bun:test';
import type { Track } from 'atolla_core/src/models/Track';
import type { Transport } from 'atolla_core/src/transports/Transport';
import type { StoreFiles } from '../FileKeyValueStore';
import type { MediaServerAccess, MediaServerTransports } from '../media-server/Transports';
import type { PlayerConfig } from '../PlayerConfig';
import type { QueueOwner } from '../state/QueueOwner';
import { isMediaTrackId, makeSourceResolver, resolveLocalSource } from './SourceResolver';

const CONFIG: PlayerConfig = {
	allowedNetworks: [
		'127.0.0.0/8',
	],
	audioDevice: 'none',
	audioPort: 45891,
	bindAddress: '127.0.0.1',
	clockPort: 45890,
	dataDir: '/var/lib/atolla',
	language: 'en',
	logLevel: 'info',
	mediaCacheDir: '/var/lib/atolla/media',
	mediaCacheGb: 3,
	name: 'Kitchen',
	port: 45889,
	streamLatencyMs: 1000,
};

describe('resolveLocalSource', () => {
	it('places a track under the media directory by its id alone', () => {
		expect(resolveLocalSource(CONFIG, '9f2c1a4b8e')).toBe('/var/lib/atolla/media/9f2c1a4b8e');
	});

	it('places a track in the media cache directory when it is apart from the data directory', () => {
		const config = {
			...CONFIG,
			mediaCacheDir: '/srv/atolla-cache',
		};

		expect(resolveLocalSource(config, '9f2c1a4b8e')).toBe('/srv/atolla-cache/9f2c1a4b8e');
	});

	it('accepts the id shapes a media server actually issues', () => {
		expect(isMediaTrackId('0f6a1c9d2b4e8f3a5c7d9e1f2a3b4c5d')).toBe(true);
		expect(isMediaTrackId('track_1')).toBe(true);
		expect(isMediaTrackId('track-1')).toBe(true);
	});

	it('refuses an id that would climb out of the media directory', () => {
		expect(resolveLocalSource(CONFIG, '../../pairing/controllers')).toBeNull();
		expect(resolveLocalSource(CONFIG, '..')).toBeNull();
		expect(resolveLocalSource(CONFIG, 'a/b')).toBeNull();
		expect(resolveLocalSource(CONFIG, '/etc/passwd')).toBeNull();
	});

	it('refuses an id carrying anything but its own characters', () => {
		expect(resolveLocalSource(CONFIG, 'track 1')).toBeNull();
		expect(resolveLocalSource(CONFIG, 'track\n1')).toBeNull();
		expect(resolveLocalSource(CONFIG, 'track\u0000')).toBeNull();
		expect(resolveLocalSource(CONFIG, 'tráck')).toBeNull();
	});

	it('refuses an id of no length and one the engine could not hold', () => {
		expect(resolveLocalSource(CONFIG, '')).toBeNull();
		expect(resolveLocalSource(CONFIG, 'x'.repeat(128))).not.toBeNull();
		expect(resolveLocalSource(CONFIG, 'x'.repeat(129))).toBeNull();
	});
});

describe('makeSourceResolver', () => {
	const TRACK: Track = {
		duration: 180,
		id: 't1',
		name: 'The Track',
	};

	function access(): MediaServerAccess {
		return {
			authHeader: 'MediaBrowser Token="abc"',
			transport: {
				getTrackCacheUrl: (trackId: string) =>
					`https://demo.jellyfin.local/Audio/${trackId}/stream.mp3?static=true`,
			} as unknown as Transport,
		};
	}

	function resolver(options: {
		files: StoreFiles;
		forUser?: MediaServerTransports['forUser'];
		owner?: string | null;
	}) {
		return makeSourceResolver({
			config: CONFIG,
			files: options.files,
			queueOwner: {
				get: () => options.owner ?? null,
			} as QueueOwner,
			transports: {
				forUser: options.forUser ?? (() => null),
				verify: () => Promise.reject(new Error('unused')),
			},
		});
	}

	function files(present: Array<string> = []): StoreFiles {
		return {
			createDirectorySync: () => true,
			existsSync: (path) => present.includes(path),
			readFileSync: () => '',
			writeFileSync: () => {},
		};
	}

	it('plays the downloaded file when the owner also has a credential', () => {
		const resolve = resolver({
			files: files([
				'/var/lib/atolla/media/t1',
			]),
			forUser: () => access(),
			owner: 'user-1',
		});

		expect(resolve(TRACK)).toEqual({
			authHeader: '',
			source: '/var/lib/atolla/media/t1',
		});
	});

	it("streams with the owner's credential when the file is not downloaded", () => {
		const resolve = resolver({
			files: files(),
			forUser: () => access(),
			owner: 'user-1',
		});

		expect(resolve(TRACK)).toEqual({
			authHeader: 'MediaBrowser Token="abc"',
			source: 'https://demo.jellyfin.local/Audio/t1/stream.mp3?static=true',
		});
	});

	it('plays the local file when no account owns the queue', () => {
		const resolve = resolver({
			files: files([
				'/var/lib/atolla/media/t1',
			]),
			owner: null,
		});

		expect(resolve(TRACK)).toEqual({
			authHeader: '',
			source: '/var/lib/atolla/media/t1',
		});
	});

	it('holds the track when no account owns the queue and its file has not arrived', () => {
		const resolve = resolver({
			files: files(),
			owner: null,
		});

		expect(resolve(TRACK)).toBeNull();
	});

	// The engine prerolls whatever it is given and announces the failure, so a queue restored before
	// its credential arrives would walk itself to the end with nobody listening.
	it('holds the track when the owner has no credential yet and the file is not there', () => {
		const resolve = resolver({
			files: files(),
			owner: 'user-1',
		});

		expect(resolve(TRACK)).toBeNull();
	});

	it('plays the downloaded file while the owner has no credential', () => {
		const resolve = resolver({
			files: files([
				'/var/lib/atolla/media/t1',
			]),
			owner: 'user-1',
		});

		expect(resolve(TRACK)).toEqual({
			authHeader: '',
			source: '/var/lib/atolla/media/t1',
		});
	});

	it('resolves nothing for an id the media directory would refuse', () => {
		const resolve = resolver({
			files: files(),
			owner: null,
		});

		expect(
			resolve({
				...TRACK,
				id: '../../pairing/controllers',
			}),
		).toBeNull();
	});
});

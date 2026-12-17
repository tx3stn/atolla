import { afterEach, describe, expect, it } from 'bun:test';
import {
	consoleLogWriter,
	getLogger,
	Logger,
	type LogWriter,
} from 'atolla_core/src/services/Logger';
import type { AudioEngine } from './audio/Engine';
import { filterLogWriter, startDaemon } from './Daemon';
import { makeFileKeyValueStore, type StoreFiles } from './FileKeyValueStore';
import type { HttpServer } from './Http';
import type { MakeHttpClient } from './media-server/Transports';
import { CONTROLLERS_KEY, PAIRING_KEY } from './Pairing';
import { pairingDir } from './PlayerConfig';
import type { PlayerIdentity } from './PlayerIdentity';

const CONFIG = {
	allowedNetworks: [
		'127.0.0.0/8',
	],
	audioDevice: 'default',
	audioPort: 45891,
	bindAddress: '0.0.0.0',
	clockPort: 45890,
	dataDir: '/var/lib/atolla',
	language: 'en',
	logLevel: 'info',
	mediaCacheDir: '/var/lib/atolla/media',
	mediaCacheGb: 3,
	name: 'Kitchen',
	port: 45889,
	streamLatencyMs: 1000,
} as const;

const IDENTITY: PlayerIdentity = {
	id: 'c2be50c9b97e1c53',
	name: 'Kitchen',
	tier: 'tight',
	version: '0.0.0',
};

function capture(): {
	entries: Array<string>;
	log: LogWriter;
} {
	const entries: Array<string> = [];
	return {
		entries,
		log: (_level, entry) => entries.push(entry),
	};
}

function fakeFiles(contents: Map<string, string> = new Map()): StoreFiles {
	return {
		createDirectorySync: () => true,
		existsSync: (path) => contents.has(path),
		readFileSync: (path) => {
			const value = contents.get(path);
			if (value === undefined) {
				throw new Error('no such file');
			}
			return value;
		},
		writeFileSync: (path, data) => {
			contents.set(path, data);
		},
	};
}

const unusedHttpClient: MakeHttpClient = () => {
	throw new Error('the daemon built an http client with no credential to use it');
};

// start() fails, as it does on a machine with no GStreamer: the daemon then schedules no poll, so
// a unit test leaves no interval running behind it. Playing for real is the e2e suite's job.
function unavailableAudio(): AudioEngine {
	return {
		clear: () => {},
		clearNext: () => {},
		configure: () => false,
		configureNext: () => false,
		consumeEvent: () => '',
		currentTrackId: () => '',
		joinSource: () => false,
		positionMs: () => 0,
		provideClock: () => false,
		receiving: () => false,
		seekToMs: () => false,
		serveStream: () => false,
		setPlaying: () => {},
		start: () => false,
	};
}

function fakeHttpServer(started: Array<string> = []): HttpServer {
	return {
		localAddress: () => '192.168.1.42',
		respond: () => true,
		setAllowedNetworks: () => {},
		setControllersPath: () => {},
		setFetchList: () => {},
		setHandler: () => {},
		setHelloBody: () => {},
		setLogLevel: () => {},
		setMedia: () => {},
		setPairingCodePath: () => {},
		start: (host, port) => {
			started.push(`${host}:${port}`);
			return port;
		},
		stop: () => {},
	};
}

describe('filterLogWriter', () => {
	it('writes entries at or above the configured level', () => {
		const entries: Array<string> = [];
		const write = filterLogWriter('warn', (_level, entry) => entries.push(entry));

		write('warn', 'a');
		write('error', 'b');

		expect(entries).toEqual([
			'a',
			'b',
		]);
	});

	it('drops entries below the configured level', () => {
		const entries: Array<string> = [];
		const write = filterLogWriter('warn', (_level, entry) => entries.push(entry));

		write('debug', 'a');
		write('info', 'b');

		expect(entries).toEqual([]);
	});
});

describe('startDaemon', () => {
	afterEach(() => {
		Logger.setWriter(consoleLogWriter);
	});

	it('routes logging from anywhere in the process to the injected writer', async () => {
		const { entries, log } = capture();

		void startDaemon({
			audio: unavailableAudio(),
			config: {
				...CONFIG,
			},
			files: fakeFiles(),
			httpServer: fakeHttpServer(),
			identity: IDENTITY,
			log,
			logLevel: 'info',
			makeHttpClient: unusedHttpClient,
			now: () => 1758000000000,
		});
		getLogger('PlaybackStore').warn('queue restore failed');

		expect(entries.some((entry) => entry.includes('[PlaybackStore]'))).toBe(true);
	});

	it('reads persisted state from the configured data directory', async () => {
		const { log } = capture();
		const reads: Array<string> = [];

		void startDaemon({
			audio: unavailableAudio(),
			config: {
				...CONFIG,
				dataDir: '/mnt/usb/atolla',
			},
			files: {
				createDirectorySync: () => true,
				existsSync: () => false,
				readFileSync: (path) => {
					reads.push(path);
					throw new Error('no such file');
				},
				writeFileSync: () => {},
			},
			httpServer: fakeHttpServer(),
			identity: IDENTITY,
			log,
			logLevel: 'info',
			makeHttpClient: unusedHttpClient,
			now: () => 1758000000000,
		});
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(reads).toContain('/mnt/usb/atolla/state/queue');
	});

	it('starts the control server on the configured host and port', async () => {
		const { log } = capture();
		const started: Array<string> = [];

		void startDaemon({
			audio: unavailableAudio(),
			config: {
				...CONFIG,
				bindAddress: '127.0.0.1',
				port: 45890,
			},
			files: fakeFiles(),
			httpServer: fakeHttpServer(started),
			identity: IDENTITY,
			log,
			logLevel: 'info',
			makeHttpClient: unusedHttpClient,
			now: () => 1758000000000,
		});

		expect(started).toEqual([
			'127.0.0.1:45890',
		]);
	});

	it('hands the allowed networks to the native side before the audio or the server can listen', async () => {
		const { log } = capture();
		const order: Array<string> = [];

		void startDaemon({
			audio: {
				...unavailableAudio(),
				start: () => {
					order.push('audio');
					return false;
				},
			},
			config: {
				...CONFIG,
				allowedNetworks: [
					'192.168.1.0/24',
					'203.0.113.7',
				],
			},
			files: fakeFiles(),
			httpServer: {
				...fakeHttpServer(),
				setAllowedNetworks: (networks) => {
					order.push(`networks ${networks.join(' ')}`);
				},
				start: (_host, port) => {
					order.push('listen');
					return port;
				},
			},
			identity: IDENTITY,
			log,
			logLevel: 'info',
			makeHttpClient: unusedHttpClient,
			now: () => 1758000000000,
		});

		expect(order).toEqual([
			'networks 192.168.1.0/24 203.0.113.7',
			'audio',
			'listen',
		]);
	});

	it('starts the audio on the configured device with the configured stream latency', async () => {
		const { log } = capture();
		const started: Array<
			[
				string,
				number,
			]
		> = [];

		void startDaemon({
			audio: {
				...unavailableAudio(),
				start: (device, streamLatencyMs) => {
					started.push([
						device,
						streamLatencyMs,
					]);
					return false;
				},
			},
			config: {
				...CONFIG,
				audioDevice: 'hw:2,0',
				streamLatencyMs: 250,
			},
			files: fakeFiles(),
			httpServer: fakeHttpServer(),
			identity: IDENTITY,
			log,
			logLevel: 'info',
			makeHttpClient: unusedHttpClient,
			now: () => 1758000000000,
		});

		expect(started).toEqual([
			[
				'hw:2,0',
				250,
			],
		]);
	});

	it('points the native side at the file the pairing store keeps the code in', async () => {
		const { log } = capture();
		const contents = new Map<string, string>();
		let codePath = '';

		void startDaemon({
			audio: unavailableAudio(),
			config: {
				...CONFIG,
			},
			files: fakeFiles(contents),
			httpServer: {
				...fakeHttpServer(),
				setPairingCodePath: (path) => {
					codePath = path;
				},
			},
			identity: IDENTITY,
			log,
			logLevel: 'info',
			makeHttpClient: unusedHttpClient,
			now: () => 1758000000000,
		});
		await makeFileKeyValueStore(fakeFiles(contents), pairingDir(CONFIG)).storeString(
			PAIRING_KEY,
			'19524002',
		);

		expect(contents.get(codePath)).toBe('19524002');
	});

	it('points the native side at the file the pairing store keeps the tokens in', async () => {
		const { log } = capture();
		const contents = new Map<string, string>();
		let controllersPath = '';

		void startDaemon({
			audio: unavailableAudio(),
			config: {
				...CONFIG,
			},
			files: fakeFiles(contents),
			httpServer: {
				...fakeHttpServer(),
				setControllersPath: (path) => {
					controllersPath = path;
				},
			},
			identity: IDENTITY,
			log,
			logLevel: 'info',
			makeHttpClient: unusedHttpClient,
			now: () => 1758000000000,
		});
		await makeFileKeyValueStore(fakeFiles(contents), pairingDir(CONFIG)).storeString(
			CONTROLLERS_KEY,
			'[]',
		);

		expect(contents.get(controllersPath)).toBe('[]');
	});

	it('creates the media directory, then hands it to the native side with the cache size in bytes', async () => {
		const { log } = capture();
		const created: Array<string> = [];
		const media: Array<
			[
				string,
				number,
				boolean,
			]
		> = [];

		void startDaemon({
			audio: unavailableAudio(),
			config: {
				...CONFIG,
				mediaCacheDir: '/srv/atolla-cache',
				mediaCacheGb: 1.5,
			},
			files: {
				...fakeFiles(),
				createDirectorySync: (path) => {
					created.push(path);
					return true;
				},
			},
			httpServer: {
				...fakeHttpServer(),
				setMedia: (path, capacityBytes) => {
					media.push([
						path,
						capacityBytes,
						created.includes(path),
					]);
				},
			},
			identity: IDENTITY,
			log,
			logLevel: 'info',
			makeHttpClient: unusedHttpClient,
			now: () => 1758000000000,
		});

		expect(media).toEqual([
			[
				'/srv/atolla-cache',
				1_500_000_000,
				true,
			],
		]);
	});

	it('starts the control server before reading the queue, so a slow restore cannot delay it', async () => {
		const { log } = capture();
		const order: Array<string> = [];

		void startDaemon({
			audio: unavailableAudio(),
			config: {
				...CONFIG,
			},
			files: {
				createDirectorySync: () => true,
				existsSync: () => false,
				readFileSync: () => {
					order.push('read');
					throw new Error('no such file');
				},
				writeFileSync: () => {},
			},
			httpServer: {
				localAddress: () => '192.168.1.42',
				respond: () => true,
				setAllowedNetworks: () => {},
				setControllersPath: () => {},
				setFetchList: () => {},
				setHandler: () => {},
				setHelloBody: () => {},
				setLogLevel: () => {},
				setMedia: () => {},
				setPairingCodePath: () => {},
				start: (_host, port) => {
					order.push('listen');
					return port;
				},
				stop: () => {},
			},
			identity: IDENTITY,
			log,
			logLevel: 'info',
			makeHttpClient: unusedHttpClient,
			now: () => 1758000000000,
		});
		await Promise.resolve();

		expect(order[0]).toBe('listen');
	});

	// The restore notifies, and the subscriber that hears it resolves the current track against the
	// owner's credential, so an owner loaded afterwards is loaded too late.
	it('loads the queue owner before the queue it belongs to', async () => {
		const { log } = capture();
		const reads: Array<string> = [];

		void startDaemon({
			audio: unavailableAudio(),
			config: {
				...CONFIG,
			},
			files: {
				createDirectorySync: () => true,
				existsSync: () => false,
				readFileSync: (path) => {
					reads.push(path);
					throw new Error('no such file');
				},
				writeFileSync: () => {},
			},
			httpServer: fakeHttpServer(),
			identity: IDENTITY,
			log,
			logLevel: 'info',
			makeHttpClient: unusedHttpClient,
			now: () => 1758000000000,
		});
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(reads).toContain('/var/lib/atolla/state/queue_owner');
		expect(reads.indexOf('/var/lib/atolla/state/queue_owner')).toBeLessThan(
			reads.indexOf('/var/lib/atolla/state/queue'),
		);
	});

	it('returns a promise that does not settle', async () => {
		const { log } = capture();

		const daemon = startDaemon({
			audio: unavailableAudio(),
			config: {
				...CONFIG,
			},
			files: fakeFiles(),
			httpServer: fakeHttpServer(),
			identity: IDENTITY,
			log,
			logLevel: 'info',
			makeHttpClient: unusedHttpClient,
			now: () => 1758000000000,
		});
		const settled = await Promise.race([
			daemon,
			Promise.resolve('pending'),
		]);

		expect(settled).toBe('pending');
	});
});

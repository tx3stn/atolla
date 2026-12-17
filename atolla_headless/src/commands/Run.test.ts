import { afterEach, describe, expect, it } from 'bun:test';
import { consoleLogWriter, Logger } from 'atolla_core/src/services/Logger';
import { type InternalError, isErrorConst } from 'atolla_core/src/utils/Errors';
import Strings from 'atolla_headless/src/Strings';
import { DATA_DIR_RESULT } from '../DataDir';
import type { MakeHttpClient } from '../media-server/Transports';
import { systemPaths } from '../Paths';
import {
	type ConfigStore,
	DEFAULT_ALLOWED_NETWORKS,
	DEFAULT_AUDIO_PORT,
	DEFAULT_BIND_ADDRESS,
	DEFAULT_CLOCK_PORT,
	DEFAULT_MEDIA_CACHE_GB,
	DEFAULT_STREAM_LATENCY_MS,
	type PlayerConfig,
} from '../PlayerConfig';
import type { PortInUse } from '../PortCheck';
import { makeTerminal } from '../terminal/Terminal';
import type { Updater } from '../Update';
import { parseArguments } from './Arguments';
import { CLI_ERROR } from './Errors';
import { CmdRun } from './Run';

const SYSTEM_PATHS = systemPaths('linux-aarch64');
const PATH = SYSTEM_PATHS.configPath;

const noHttpClient: MakeHttpClient = () => {
	throw new Error('this command has no media server to reach');
};

function notUpdating(): never {
	throw new Error('this command updates nothing');
}

const noUpdate: Updater = {
	executablePath: notUpdating,
	install: notUpdating,
	platform: notUpdating,
};

const CONFIG: PlayerConfig = {
	allowedNetworks: DEFAULT_ALLOWED_NETWORKS,
	audioDevice: 'default',
	audioPort: DEFAULT_AUDIO_PORT,
	bindAddress: DEFAULT_BIND_ADDRESS,
	clockPort: DEFAULT_CLOCK_PORT,
	dataDir: SYSTEM_PATHS.dataDir,
	language: 'en',
	logLevel: 'info',
	mediaCacheDir: SYSTEM_PATHS.mediaCacheDir,
	mediaCacheGb: DEFAULT_MEDIA_CACHE_GB,
	name: 'Kitchen',
	port: 45889,
	streamLatencyMs: DEFAULT_STREAM_LATENCY_MS,
};

function context(
	read: ConfigStore['read'],
	lines: Array<string> = [],
	localAddress: () => string = () => '192.168.1.42',
	portInUse: PortInUse = () => false,
) {
	const stored = new Map<string, string>();
	let next = 0;

	return {
		args: parseArguments([], CmdRun.flags),
		audio: {
			clear: () => {},
			clearNext: () => {},
			configure: () => true,
			configureNext: () => true,
			consumeEvent: () => '',
			currentTrackId: () => '',
			joinSource: () => true,
			positionMs: () => 0,
			provideClock: () => true,
			receiving: () => false,
			seekToMs: () => true,
			serveStream: () => true,
			setPlaying: () => {},
			start: () => true,
		},
		audioDevices: () => [],
		config: {
			path: PATH,
			read,
			searched: [
				PATH,
			],
			write: () => {},
		},
		disableCoreDumps: () => {},
		files: {
			createDirectorySync: () => true,
			existsSync: (path: string) => stored.has(path),
			readFileSync: (path: string) => {
				const value = stored.get(path);
				if (value === undefined) {
					throw new Error('no such file');
				}
				return value;
			},
			writeFileSync: (path: string, data: string) => {
				stored.set(path, data);
			},
		},
		httpServer: {
			localAddress,
			respond: () => true,
			setAllowedNetworks: () => {},
			setControllersPath: () => {},
			setFetchList: () => {},
			setHandler: () => {},
			setHelloBody: () => {},
			setLogLevel: () => {},
			setMedia: () => {},
			setPairingCodePath: () => {},
			start: (_host: string, port: number) => port,
			stop: () => {},
		},
		logLevel: CONFIG.logLevel,
		makeHttpClient: noHttpClient,
		paths: SYSTEM_PATHS,
		portInUse,
		prepareDataDir: (_path: string): number => DATA_DIR_RESULT.private,
		randomBytes: (count: number) =>
			Uint8Array.from(
				{
					length: count,
				},
				() => next++ & 0xff,
			),
		setLanguage: () => {},
		terminal: makeTerminal((text) => lines.push(text.replace(/\n$/, '')), false),
		update: noUpdate,
		version: '1.2.0',
	};
}

function flush(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

async function refusal(run: () => Promise<number>): Promise<InternalError<string>> {
	try {
		await run();
	} catch (error) {
		if (isErrorConst(error) && error.err === CLI_ERROR.err) {
			return error;
		}

		throw error;
	}

	throw new Error('expected a cli error');
}

describe('CmdRun', () => {
	afterEach(() => {
		Logger.setWriter(consoleLogWriter);
	});

	it('rejects naming the config path when no config exists', async () => {
		try {
			await CmdRun.run(context(() => undefined));
		} catch (error) {
			expect(isErrorConst(error) && error.err === CLI_ERROR.err).toBe(true);
			expect(isErrorConst(error) && error.detail).toContain(PATH);
			return;
		}

		throw new Error('expected a cli error');
	});

	it('turns off core dumps before the server starts listening', async () => {
		const calls: Array<string> = [];
		const base = context(() => CONFIG);

		void CmdRun.run({
			...base,
			disableCoreDumps: () => {
				calls.push('core dumps');
			},
			httpServer: {
				...base.httpServer,
				start: (_host: string, port: number) => {
					calls.push('listen');
					return port;
				},
			},
		});
		await flush();

		expect(calls).toEqual([
			'core dumps',
			'listen',
		]);
	});

	it('refuses to run when its data directory is open to other users, before writing or printing anything', async () => {
		const lines: Array<string> = [];
		const written: Array<string> = [];
		const base = context(() => CONFIG, lines);

		const error = await refusal(() =>
			CmdRun.run({
				...base,
				files: {
					...base.files,
					writeFileSync: (path: string) => {
						written.push(path);
					},
				},
				prepareDataDir: (path) =>
					path === CONFIG.dataDir ? DATA_DIR_RESULT.open : DATA_DIR_RESULT.private,
			}),
		);

		expect(error.detail).toBe(Strings.errorDataDirOpen(CONFIG.dataDir));
		expect(written).toEqual([]);
		expect(lines).toEqual([]);
	});

	it('carries on when its data directory cannot be prepared, leaving the first write to report it', async () => {
		const calls: Array<string> = [];
		const base = context(() => CONFIG);

		void CmdRun.run({
			...base,
			httpServer: {
				...base.httpServer,
				start: (_host: string, port: number) => {
					calls.push('listen');
					return port;
				},
			},
			prepareDataDir: () => DATA_DIR_RESULT.failed,
		});
		await flush();

		expect(calls).toEqual([
			'listen',
		]);
	});

	it('checks each port on the bind address with the protocol it serves', async () => {
		const checked: Array<
			[
				string,
				number,
				string,
			]
		> = [];
		const config = {
			...CONFIG,
			bindAddress: '192.168.1.42',
		};

		void CmdRun.run(
			context(
				() => config,
				[],
				undefined,
				(host, port, protocol) => {
					checked.push([
						host,
						port,
						protocol,
					]);
					return false;
				},
			),
		);
		await flush();

		expect(checked).toEqual([
			[
				'192.168.1.42',
				CONFIG.port,
				'tcp',
			],
			[
				'192.168.1.42',
				CONFIG.audioPort,
				'tcp',
			],
			[
				'192.168.1.42',
				CONFIG.clockPort,
				'udp',
			],
		]);
	});

	it('refuses to run when its control port is in use, before printing anything', async () => {
		const lines: Array<string> = [];
		const portInUse: PortInUse = (_host, port) => port === CONFIG.port;

		const error = await refusal(() =>
			CmdRun.run(context(() => CONFIG, lines, undefined, portInUse)),
		);

		expect(error.detail).toBe(Strings.errorPortInUse('port', `${CONFIG.port}`));
		expect(lines).toEqual([]);
	});

	it('refuses to run when its audio port is in use', async () => {
		const portInUse: PortInUse = (_host, port) => port === CONFIG.audioPort;

		const error = await refusal(() => CmdRun.run(context(() => CONFIG, [], undefined, portInUse)));

		expect(error.detail).toBe(Strings.errorPortInUse('audioPort', `${CONFIG.audioPort}`));
	});

	it('refuses to run when its clock port is in use', async () => {
		const portInUse: PortInUse = (_host, port) => port === CONFIG.clockPort;

		const error = await refusal(() => CmdRun.run(context(() => CONFIG, [], undefined, portInUse)));

		expect(error.detail).toBe(Strings.errorPortInUse('clockPort', `${CONFIG.clockPort}`));
	});

	it('banners the configured audio device and control address', async () => {
		const lines: Array<string> = [];
		const config = {
			...CONFIG,
			audioDevice: 'hw:2,0',
			bindAddress: '192.168.1.42',
			port: 45890,
		};

		void CmdRun.run(context(() => config, lines));
		await flush();

		expect(lines.some((line) => line.includes('hw:2,0'))).toBe(true);
		expect(lines.some((line) => line.includes('http://192.168.1.42:45890'))).toBe(true);
	});

	it('banners the resolved url when bound to every interface', async () => {
		const lines: Array<string> = [];

		void CmdRun.run(
			context(
				() => CONFIG,
				lines,
				() => '10.0.0.7',
			),
		);
		await flush();

		expect(lines.some((line) => line.includes('http://10.0.0.7:45889'))).toBe(true);
	});

	it('banners the real player id rather than a placeholder', async () => {
		const lines: Array<string> = [];

		void CmdRun.run(context(() => CONFIG, lines));
		await flush();

		expect(lines.some((line) => /\b[0-9a-f]{16}\b/.test(line))).toBe(true);
	});

	it('banners a controller count of zero before anything has paired', async () => {
		const lines: Array<string> = [];

		void CmdRun.run(context(() => CONFIG, lines));
		await flush();

		expect(lines.some((line) => /fieldControllers\s+0$/.test(line))).toBe(true);
	});

	it('makes no pairing code, so pairing stays closed until atolla pair', async () => {
		const ran = context(() => CONFIG);

		void CmdRun.run(ran);
		await flush();

		expect(ran.files.existsSync(`${CONFIG.dataDir}/pairing/code`)).toBe(false);
	});

	it('colours the log lines when the terminal has colour', async () => {
		const lines: Array<string> = [];

		void CmdRun.run({
			...context(() => CONFIG),
			terminal: makeTerminal((text) => lines.push(text), true),
		});
		await flush();

		const level = '\x1b[0m \x1b[38;2;0;191;160m[INFO]\x1b[0m [daemon] ';
		expect(lines.some((line) => line.startsWith('\x1b[2m') && line.includes(level))).toBe(true);
	});

	it('reuses the player id persisted under the configured data directory', async () => {
		const first: Array<string> = [];
		const second: Array<string> = [];
		const shared = context(() => CONFIG, first);

		void CmdRun.run(shared);
		await flush();
		void CmdRun.run({
			...shared,
			terminal: makeTerminal((text) => second.push(text), false),
		});
		await flush();

		const id = (line: Array<string>) => line.join('').match(/\b[0-9a-f]{16}\b/)?.[0];
		expect(id(second)).toBe(id(first));
	});
});

import { describe, expect, it } from 'bun:test';
import { isErrorConst } from 'atolla_core/src/utils/Errors';
import { DATA_DIR_RESULT } from '../DataDir';
import type { MakeHttpClient } from '../media-server/Transports';
import { systemPaths } from '../Paths';
import { DEFAULT_BIND_ADDRESS, type PlayerConfig } from '../PlayerConfig';
import type { PortInUse } from '../PortCheck';
import { makeTerminal } from '../terminal/Terminal';
import type { Updater } from '../Update';
import { parseArguments } from './Arguments';
import { CmdConfig } from './Config';
import { CLI_ERROR } from './Errors';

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

const noPortCheck: PortInUse = () => {
	throw new Error('this command binds no ports');
};

const CONFIG: PlayerConfig = {
	allowedNetworks: [
		'192.168.1.0/24',
	],
	audioDevice: 'default',
	audioPort: 45991,
	bindAddress: DEFAULT_BIND_ADDRESS,
	clockPort: 45990,
	dataDir: SYSTEM_PATHS.dataDir,
	language: 'en',
	logLevel: 'info',
	mediaCacheDir: '/srv/atolla-cache',
	mediaCacheGb: 20,
	name: 'Kitchen',
	port: 45889,
	streamLatencyMs: 250,
};

function context(argv: Array<string>) {
	const lines: Array<string> = [];
	const written: Array<PlayerConfig> = [];
	let stored: PlayerConfig = {
		...CONFIG,
	};

	return {
		context: {
			args: parseArguments(argv, CmdConfig.flags),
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
				read: () => stored,
				searched: [
					PATH,
				],
				write: (config: PlayerConfig) => {
					written.push(config);
					stored = config;
				},
			},
			disableCoreDumps: () => {},
			files: {
				createDirectorySync: () => true,
				existsSync: () => false,
				readFileSync: () => '',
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
				start: (_host: string, port: number) => port,
				stop: () => {},
			},
			logLevel: CONFIG.logLevel,
			makeHttpClient: noHttpClient,
			paths: SYSTEM_PATHS,
			portInUse: noPortCheck,
			prepareDataDir: () => DATA_DIR_RESULT.private,
			randomBytes: (count: number) => new Uint8Array(count),
			setLanguage: () => {},
			terminal: makeTerminal((text) => lines.push(text.replace(/\n$/, '')), false),
			update: noUpdate,
			version: '1.2.0',
		},
		lines,
		written,
	};
}

describe('CmdConfig', () => {
	it('prints the current configuration when given nothing to change', async () => {
		const { context: ctx, lines, written } = context([]);

		await CmdConfig.run(ctx);

		expect(written).toEqual([]);
		expect(lines.join('\n')).toContain('"port": 45889');
	});

	it('updates the port, leaving every other field alone', async () => {
		const { context: ctx, written } = context([
			'--port',
			'45890',
		]);

		await CmdConfig.run(ctx);

		expect(written).toEqual([
			{
				...CONFIG,
				port: 45890,
			},
		]);
	});

	it('updates the audio device', async () => {
		const { context: ctx, written } = context([
			'--audio-device',
			'hw:2,0',
		]);

		await CmdConfig.run(ctx);

		expect(written).toEqual([
			{
				...CONFIG,
				audioDevice: 'hw:2,0',
			},
		]);
	});

	it('rejects a port that could not be bound without writing', async () => {
		const { context: ctx, written } = context([
			'--port',
			'http',
		]);

		try {
			await CmdConfig.run(ctx);
		} catch (error) {
			expect(isErrorConst(error) && error.err === CLI_ERROR.err).toBe(true);
			expect(written).toEqual([]);
			return;
		}

		throw new Error('expected a cli error');
	});
});

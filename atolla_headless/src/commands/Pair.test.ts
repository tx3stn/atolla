import { describe, expect, it } from 'bun:test';
import { isErrorConst } from 'atolla_core/src/utils/Errors';
import Strings from 'atolla_headless/src/Strings';
import { DATA_DIR_RESULT, type PrepareDataDir } from '../DataDir';
import type { MakeHttpClient } from '../media-server/Transports';
import type { PairedController } from '../Pairing';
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
import { CLI_ERROR, USAGE_ERROR } from './Errors';
import { CmdPair } from './Pair';

const SYSTEM_PATHS = systemPaths('linux-aarch64');
const PATH = SYSTEM_PATHS.configPath;
const CONTROLLERS_PATH = `${SYSTEM_PATHS.dataDir}/pairing/controllers`;

const PHONE: PairedController = {
	controllerId: 'atolla-4f3c9a1de8b27065',
	controllerName: 'pixel 8',
	pairedAt: 1756857600000,
	token: 'a3f1c85da3f1c85da3f1c85da3f1c85da3f1c85da3f1c85da3f1c85da3f1c85d',
};

const TABLET: PairedController = {
	controllerId: 'atolla-8b1f2c3d4e5f6071',
	controllerName: 'tablet',
	pairedAt: 1764331200000,
	token: '5d8c1f3a5d8c1f3a5d8c1f3a5d8c1f3a5d8c1f3a5d8c1f3a5d8c1f3a5d8c1f3a',
};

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

function harness(
	read: ConfigStore['read'] = () => CONFIG,
	localAddress: () => string = () => '192.168.1.42',
	writable = true,
	prepareDataDir: PrepareDataDir = () => DATA_DIR_RESULT.private,
) {
	const stored = new Map<string, string>();
	let next = 0;

	return {
		run: async (argv: Array<string> = []) => {
			const lines: Array<string> = [];
			const exitCode = await CmdPair.run({
				args: parseArguments(argv, CmdPair.flags),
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
						if (!writable) {
							throw new Error(`Could not store the file at path: '${path}'`);
						}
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
				portInUse: noPortCheck,
				prepareDataDir,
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
			});

			return {
				exitCode,
				lines,
			};
		},
		stored,
	};
}

function codeFrom(lines: Array<string>): string | undefined {
	return lines.find((line) => line.startsWith('code: '))?.slice('code: '.length);
}

function urlFrom(lines: Array<string>): string | undefined {
	return lines.find((line) => line.startsWith(' url: '))?.slice(' url: '.length);
}

describe('CmdPair', () => {
	it('rejects naming the config path when no config exists', async () => {
		try {
			await harness(() => undefined).run();
		} catch (error) {
			expect(isErrorConst(error) && error.err === CLI_ERROR.err).toBe(true);
			expect(isErrorConst(error) && error.detail).toContain(PATH);
			return;
		}

		throw new Error('expected a cli error');
	});

	it('refuses when its data directory is open to other users, before writing anything', async () => {
		const pair = harness(undefined, undefined, undefined, (path) =>
			path === SYSTEM_PATHS.dataDir ? DATA_DIR_RESULT.open : DATA_DIR_RESULT.private,
		);

		try {
			await pair.run();
		} catch (error) {
			expect(isErrorConst(error) && error.err === CLI_ERROR.err).toBe(true);
			expect(isErrorConst(error) && error.detail).toBe(
				Strings.errorDataDirOpen(SYSTEM_PATHS.dataDir),
			);
			expect(pair.stored.size).toBe(0);
			return;
		}

		throw new Error('expected a cli error');
	});

	it('reports an unreadable pairing code when it cannot store one', async () => {
		try {
			await harness(undefined, undefined, false).run();
		} catch (error) {
			expect(isErrorConst(error) && error.err === CLI_ERROR.err).toBe(true);
			expect(isErrorConst(error) && error.detail).toBe(Strings.errorPairingUnreadable());
			return;
		}

		throw new Error('expected a cli error');
	});

	it('prints a grouped code on a stable machine readable line', async () => {
		const { lines } = await harness().run();

		expect(codeFrom(lines)).toMatch(/^\d{4} \d{4}$/);
	});

	it('prints the url a controller reaches it on', async () => {
		const { lines } = await harness().run();

		expect(urlFrom(lines)).toBe('http://192.168.1.42:45889');
	});

	it('prints the configured bind address when it names one interface', async () => {
		const { lines } = await harness(() => ({
			...CONFIG,
			bindAddress: '10.0.0.7',
		})).run();

		expect(urlFrom(lines)).toBe('http://10.0.0.7:45889');
	});

	it('prints a new code on every invocation', async () => {
		const pair = harness();

		const first = codeFrom((await pair.run()).lines);
		const second = codeFrom((await pair.run()).lines);

		expect(second).not.toBe(first);
	});

	it('says when the code expires, under the code', async () => {
		const { lines } = await harness().run();

		const code = lines.findIndex((line) => line.startsWith('code: '));
		expect(lines[code + 1]).toBe(Strings.pairingExpires());
	});

	it('writes the code under the configured pairing directory', async () => {
		const pair = harness();

		await pair.run();

		expect([
			...pair.stored.keys(),
		]).toContain(`${SYSTEM_PATHS.dataDir}/pairing/code`);
	});

	it('makes a new code with --reset', async () => {
		const pair = harness();

		const before = codeFrom((await pair.run()).lines);
		const after = codeFrom(
			(
				await pair.run([
					'--reset',
				])
			).lines,
		);

		expect(after).toMatch(/^\d{4} \d{4}$/);
		expect(after).not.toBe(before);
	});

	it('forgets paired controllers with --reset', async () => {
		const pair = harness();
		await pair.run();
		pair.stored.set(
			`${SYSTEM_PATHS.dataDir}/pairing/controllers`,
			JSON.stringify([
				{
					controllerId: 'c1',
					controllerName: 'Phone',
					pairedAt: 1756857600000,
					token: 'a3f1c85da3f1c85da3f1c85da3f1c85da3f1c85da3f1c85da3f1c85da3f1c85d',
				},
			]),
		);

		await pair.run([
			'--reset',
		]);

		expect(
			JSON.parse(pair.stored.get(`${SYSTEM_PATHS.dataDir}/pairing/controllers`) ?? 'null'),
		).toEqual([]);
	});

	it('lists each paired controller with when it paired and the id to forget it by', async () => {
		const pair = harness();
		pair.stored.set(
			CONTROLLERS_PATH,
			JSON.stringify([
				PHONE,
				TABLET,
			]),
		);

		const { lines } = await pair.run();

		expect(lines.slice(-3)).toEqual([
			Strings.pairingControllers(),
			'  pixel 8  2025-09-03T00:00:00.000Z  atolla-4f3c9a1de8b27065',
			'  tablet   2025-11-28T12:00:00.000Z  atolla-8b1f2c3d4e5f6071',
		]);
	});

	it('says so when no controller is paired', async () => {
		const { lines } = await harness().run();

		expect(lines[lines.length - 1]).toBe(Strings.pairingNoControllers());
	});

	it('forgets one controller with --forget and keeps the rest', async () => {
		const pair = harness();
		pair.stored.set(
			CONTROLLERS_PATH,
			JSON.stringify([
				PHONE,
				TABLET,
			]),
		);

		const { lines } = await pair.run([
			'--forget',
			PHONE.controllerId,
		]);

		expect(lines[0]).toBe(Strings.pairingForgot(PHONE.controllerName));
		expect(JSON.parse(pair.stored.get(CONTROLLERS_PATH) ?? 'null')).toEqual([
			TABLET,
		]);
		expect(lines[lines.length - 1]).toContain(TABLET.controllerId);
		expect(lines.join('\n')).not.toContain(PHONE.controllerId);
	});

	it('opens no pairing when it forgets a controller', async () => {
		const pair = harness();
		pair.stored.set(
			CONTROLLERS_PATH,
			JSON.stringify([
				PHONE,
				TABLET,
			]),
		);

		const { lines } = await pair.run([
			'--forget',
			PHONE.controllerId,
		]);

		expect(codeFrom(lines)).toBeUndefined();
		expect(urlFrom(lines)).toBeUndefined();
		expect(pair.stored.has(`${SYSTEM_PATHS.dataDir}/pairing/code`)).toBe(false);
	});

	it('refuses to forget an id no controller paired under, and changes nothing', async () => {
		const pair = harness();
		const stored = JSON.stringify([
			PHONE,
		]);
		pair.stored.set(CONTROLLERS_PATH, stored);

		try {
			await pair.run([
				'--forget',
				'atolla-0000000000000000',
			]);
		} catch (error) {
			expect(isErrorConst(error) && error.err === CLI_ERROR.err).toBe(true);
			expect(isErrorConst(error) && error.detail).toBe(
				Strings.errorUnknownController('atolla-0000000000000000'),
			);
			expect(pair.stored.get(CONTROLLERS_PATH)).toBe(stored);
			return;
		}

		throw new Error('expected a cli error');
	});

	it('says --forget needs a value when it is given an empty one', async () => {
		try {
			await harness().run([
				'--forget',
				'',
			]);
		} catch (error) {
			expect(isErrorConst(error) && error.err === USAGE_ERROR.err).toBe(true);
			expect(isErrorConst(error) && error.detail).toBe(Strings.errorMissingValue('--forget'));
			return;
		}

		throw new Error('expected a usage error');
	});

	it('resets every controller when --forget comes with --reset', async () => {
		const pair = harness();
		pair.stored.set(
			CONTROLLERS_PATH,
			JSON.stringify([
				PHONE,
				TABLET,
			]),
		);

		const { exitCode } = await pair.run([
			'--forget',
			PHONE.controllerId,
			'--reset',
		]);

		expect(exitCode).toBe(0);
		expect(JSON.parse(pair.stored.get(CONTROLLERS_PATH) ?? 'null')).toEqual([]);
	});
});

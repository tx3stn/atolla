import { describe, expect, it } from 'bun:test';
import { isErrorConst } from 'atolla_core/src/utils/Errors';
import Strings from 'atolla_headless/src/Strings';
import { CLI_ERROR } from './commands/Errors';
import {
	CONFIG_SCHEMA_URL,
	type ConfigFiles,
	DEFAULT_ALLOWED_NETWORKS,
	DEFAULT_AUDIO_DEVICE,
	DEFAULT_AUDIO_PORT,
	DEFAULT_BIND_ADDRESS,
	DEFAULT_CLOCK_PORT,
	DEFAULT_LOG_LEVEL,
	DEFAULT_MEDIA_CACHE_GB,
	DEFAULT_PORT,
	DEFAULT_STREAM_LATENCY_MS,
	MAX_ALLOWED_NETWORKS,
	makeConfigStore,
	mediaCacheBytes,
	missingConfigError,
	type PlayerConfig,
	readLogLevel,
	readPort,
} from './PlayerConfig';

const PATH = '/etc/atolla/player.json';

const CONFIG: PlayerConfig = {
	allowedNetworks: DEFAULT_ALLOWED_NETWORKS,
	audioDevice: DEFAULT_AUDIO_DEVICE,
	audioPort: DEFAULT_AUDIO_PORT,
	bindAddress: DEFAULT_BIND_ADDRESS,
	clockPort: DEFAULT_CLOCK_PORT,
	dataDir: '/var/lib/atolla',
	language: 'en',
	logLevel: DEFAULT_LOG_LEVEL,
	mediaCacheDir: '/var/cache/atolla',
	mediaCacheGb: DEFAULT_MEDIA_CACHE_GB,
	name: 'kitchen',
	port: DEFAULT_PORT,
	streamLatencyMs: DEFAULT_STREAM_LATENCY_MS,
};

function configWith(fields: Record<string, unknown>): string {
	return JSON.stringify({
		...CONFIG,
		...fields,
	});
}

function configWithout(field: string): string {
	const { [field]: _, ...rest } = CONFIG as unknown as Record<string, unknown>;
	return JSON.stringify(rest);
}

function readProblems(contents: string): Array<string> {
	const { files } = fakeFiles(contents);

	try {
		makeConfigStore(files, PATH).read();
	} catch (error) {
		if (!isErrorConst(error) || error.err !== CLI_ERROR.err) {
			throw error;
		}
		const [header, ...problems] = error.detail.split('\n');
		expect(header).toBe(Strings.errorConfigProblems(PATH));
		return problems.map((problem) => problem.trim());
	}

	throw new Error(`expected the config to be refused: ${contents}`);
}

function fakeFiles(initial?: string) {
	const written: Array<
		[
			string,
			string,
		]
	> = [];
	const directories: Array<string> = [];
	let contents = initial;

	const files: ConfigFiles = {
		createDirectorySync: (path) => {
			directories.push(path);
			return true;
		},
		readFileSync: (path) => {
			if (path !== PATH || contents === undefined) {
				throw new Error('no such file');
			}
			return contents;
		},
		writeFileSync: (path, data) => {
			written.push([
				path,
				data,
			]);
			contents = data;
		},
	};

	return {
		directories,
		files,
		written,
	};
}

describe('makeConfigStore read', () => {
	it('returns undefined when the file is absent', () => {
		const { files } = fakeFiles();

		expect(makeConfigStore(files, PATH).read()).toBeUndefined();
	});

	it('reads every field the operator set', () => {
		const config: PlayerConfig = {
			allowedNetworks: [
				'192.168.1.0/24',
				'203.0.113.7',
				'0.0.0.0/0',
			],
			audioDevice: 'hw:2,0',
			audioPort: 45991,
			bindAddress: '192.168.1.42',
			clockPort: 45990,
			dataDir: '/srv/atolla',
			language: 'fr',
			logLevel: 'debug',
			mediaCacheDir: '/srv/atolla-cache',
			mediaCacheGb: 1.5,
			name: 'living room',
			port: 45890,
			streamLatencyMs: 250,
		};
		const { files } = fakeFiles(JSON.stringify(config));

		expect(makeConfigStore(files, PATH).read()).toEqual(config);
	});

	it('reads an empty list of allowed networks as it is', () => {
		const { files } = fakeFiles(
			configWith({
				allowedNetworks: [],
			}),
		);

		expect(makeConfigStore(files, PATH).read()?.allowedNetworks).toEqual([]);
	});

	it('names every field that is missing', () => {
		for (const field of Object.keys(CONFIG)) {
			expect(readProblems(configWithout(field))).toEqual([
				Strings.configProblemMissing(field),
			]);
		}
	});

	it('names a port that could not be bound', () => {
		for (const field of [
			'audioPort',
			'clockPort',
			'port',
		]) {
			for (const port of [
				'45890',
				45890.5,
				0,
				70000,
				null,
			]) {
				expect(
					readProblems(
						configWith({
							[field]: port,
						}),
					),
				).toEqual([
					Strings.configProblemPort(field),
				]);
			}
		}
	});

	it('names a stream latency that is not a whole number of milliseconds above zero', () => {
		for (const latency of [
			'250',
			250.5,
			0,
			-250,
		]) {
			expect(
				readProblems(
					configWith({
						streamLatencyMs: latency,
					}),
				),
			).toEqual([
				Strings.configProblemWholeNumber('streamLatencyMs'),
			]);
		}
	});

	it('names a media cache size that is not a number above zero', () => {
		for (const size of [
			'3',
			0,
			-1,
			null,
		]) {
			expect(
				readProblems(
					configWith({
						mediaCacheGb: size,
					}),
				),
			).toEqual([
				Strings.configProblemAboveZero('mediaCacheGb'),
			]);
		}
	});

	it('names a bind address that is not one IPv4 address', () => {
		for (const address of [
			'localhost',
			'192.168.1',
			'192.168.1.256',
			'::1',
			45889,
		]) {
			expect(
				readProblems(
					configWith({
						bindAddress: address,
					}),
				),
			).toEqual([
				Strings.configProblemAddress('bindAddress'),
			]);
		}
	});

	it('names a log level or language it does not know, listing the ones it does', () => {
		expect(
			readProblems(
				configWith({
					logLevel: 'chatty',
				}),
			),
		).toEqual([
			Strings.configProblemOneOf('logLevel', 'debug, info, warn, error'),
		]);
		expect(
			readProblems(
				configWith({
					language: 'martian',
				}),
			),
		).toEqual([
			Strings.configProblemOneOf('language', 'en, fr'),
		]);
	});

	it('names an allowed networks list with any entry that is not an IPv4 network', () => {
		for (const networks of [
			'192.168.0.0/16',
			null,
			[
				'192.168.0.0/16',
				7,
			],
			[
				'192.168.0.0/33',
			],
			[
				'192.168.0.0/08',
			],
			[
				'192.168.0.0/',
			],
			[
				'192.168.0',
			],
			[
				'192.168.0.256',
			],
			[
				'010.0.0.0/8',
			],
			[
				' 10.0.0.0/8',
			],
			[
				'fd00::/8',
			],
			[
				'192.168.0.0/16',
				'::1',
			],
		]) {
			expect(
				readProblems(
					configWith({
						allowedNetworks: networks,
					}),
				),
			).toEqual([
				Strings.configProblemNetworks('allowedNetworks', `${MAX_ALLOWED_NETWORKS}`),
			]);
		}
	});

	it('names an allowed networks list longer than the player holds', () => {
		const networks = Array.from(
			{
				length: MAX_ALLOWED_NETWORKS + 1,
			},
			(_, index) => `10.0.0.${index}`,
		);

		expect(
			readProblems(
				configWith({
					allowedNetworks: networks,
				}),
			),
		).toEqual([
			Strings.configProblemNetworks('allowedNetworks', `${MAX_ALLOWED_NETWORKS}`),
		]);
	});

	it('names a text field that is empty or not text', () => {
		for (const field of [
			'audioDevice',
			'dataDir',
			'mediaCacheDir',
			'name',
		]) {
			for (const text of [
				'',
				3,
				null,
				[
					'/srv/atolla',
				],
			]) {
				expect(
					readProblems(
						configWith({
							[field]: text,
						}),
					),
				).toEqual([
					Strings.configProblemText(field),
				]);
			}
		}
	});

	it('lists every problem in one error, so the file can be fixed in one go', () => {
		const contents = JSON.stringify({
			...JSON.parse(configWithout('mediaCacheDir')),
			logLevel: 'chatty',
			port: '45889',
		});

		expect(readProblems(contents)).toEqual([
			Strings.configProblemOneOf('logLevel', 'debug, info, warn, error'),
			Strings.configProblemMissing('mediaCacheDir'),
			Strings.configProblemPort('port'),
		]);
	});

	it('reports a file that exists but cannot be parsed as a config', () => {
		for (const contents of [
			'not json',
			'null',
			'[]',
			'3',
		]) {
			const { files } = fakeFiles(contents);

			try {
				makeConfigStore(files, PATH).read();
			} catch (error) {
				expect(isErrorConst(error) && error.err === CLI_ERROR.err).toBe(true);
				expect(isErrorConst(error) && error.detail).toBe(Strings.errorConfigInvalid(PATH));
				continue;
			}

			throw new Error(`expected a cli error for ${contents}`);
		}
	});
});

describe('makeConfigStore write', () => {
	it('creates every level of the containing directory before writing', () => {
		const { directories, files } = fakeFiles();

		makeConfigStore(files, PATH).write({
			...CONFIG,
			name: 'living room',
		});

		expect(directories).toEqual([
			'/etc',
			'/etc/atolla',
		]);
	});

	it('round-trips through read', () => {
		const { files } = fakeFiles();
		const store = makeConfigStore(files, PATH);
		const config: PlayerConfig = {
			...CONFIG,
			audioDevice: 'hw:2,0',
			language: 'fr',
			logLevel: 'warn',
			name: 'bedroom',
			port: 45890,
		};

		store.write(config);

		expect(store.read()).toEqual(config);
	});

	it('links the written file to its schema', () => {
		const { files, written } = fakeFiles();

		makeConfigStore(files, PATH).write(CONFIG);

		expect(JSON.parse(written[0][1]).$schema).toBe(CONFIG_SCHEMA_URL);
	});

	it('writes newline-terminated json so the file edits cleanly by hand', () => {
		const { files, written } = fakeFiles();

		makeConfigStore(files, PATH).write({
			...CONFIG,
			name: 'hall',
		});

		expect(written[0][1].endsWith('\n')).toBe(true);
	});
});

describe('missingConfigError', () => {
	it('names the one file it looked for', () => {
		const { files } = fakeFiles();

		expect(missingConfigError(makeConfigStore(files, PATH)).detail).toBe(
			Strings.errorConfigMissing(PATH),
		);
	});

	it('names both files when it looked for your own config and then the system one', () => {
		const { files } = fakeFiles();
		const own = '/home/kitchen/.config/atolla/player.json';

		expect(
			missingConfigError(
				makeConfigStore(files, PATH, [
					own,
					PATH,
				]),
			).detail,
		).toBe(Strings.errorConfigMissingEither(own, PATH));
	});
});

describe('mediaCacheBytes', () => {
	it('counts a gigabyte as a thousand million bytes, as disks are sold', () => {
		expect(
			mediaCacheBytes({
				...CONFIG,
				mediaCacheGb: 1.5,
			}),
		).toBe(1_500_000_000);
	});
});

describe('readPort', () => {
	it('accepts a port a socket could bind', () => {
		expect(readPort('45890')).toBe(45890);
	});

	it('rejects anything that is not a whole number in range, naming the value', () => {
		for (const value of [
			'',
			'http',
			'45890.5',
			'0',
			'65536',
		]) {
			try {
				readPort(value);
			} catch (error) {
				expect(isErrorConst(error) && error.err === CLI_ERROR.err).toBe(true);
				expect(isErrorConst(error) && error.detail).toContain(value);
				continue;
			}

			throw new Error(`expected a cli error for ${value}`);
		}
	});
});

describe('readLogLevel', () => {
	it('accepts a level the logger writes', () => {
		expect(readLogLevel('warn')).toBe('warn');
	});

	it('rejects an unknown level, naming it', () => {
		try {
			readLogLevel('chatty');
		} catch (error) {
			expect(isErrorConst(error) && error.err === CLI_ERROR.err).toBe(true);
			expect(isErrorConst(error) && error.detail).toContain('chatty');
			return;
		}

		throw new Error('expected a cli error');
	});
});

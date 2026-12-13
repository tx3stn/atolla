import { describe, expect, it } from 'bun:test';
import { isErrorConst } from 'atolla_core/src/utils/Errors';
import { CLI_ERROR } from './commands/Errors';
import {
	CONFIG_SCHEMA_URL,
	type ConfigFiles,
	DEFAULT_ALLOWED_NETWORKS,
	DEFAULT_AUDIO_DEVICE,
	DEFAULT_AUDIO_PORT,
	DEFAULT_BIND_ADDRESS,
	DEFAULT_CLOCK_PORT,
	DEFAULT_DATA_DIR,
	DEFAULT_LOG_LEVEL,
	DEFAULT_MEDIA_CACHE_GB,
	DEFAULT_PORT,
	DEFAULT_STREAM_LATENCY_MS,
	MAX_ALLOWED_NETWORKS,
	makeConfigStore,
	mediaCacheBytes,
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
	dataDir: DEFAULT_DATA_DIR,
	language: 'en',
	logLevel: DEFAULT_LOG_LEVEL,
	mediaCacheDir: `${DEFAULT_DATA_DIR}/media`,
	mediaCacheGb: DEFAULT_MEDIA_CACHE_GB,
	name: 'kitchen',
	port: DEFAULT_PORT,
	streamLatencyMs: DEFAULT_STREAM_LATENCY_MS,
};

function fakeFiles(initial?: string) {
	const written: Array<[string, string]> = [];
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
			written.push([path, data]);
			contents = data;
		},
	};

	return { directories, files, written };
}

describe('makeConfigStore read', () => {
	it('returns undefined when the file is absent', () => {
		const { files } = fakeFiles();

		expect(makeConfigStore(files, PATH).read()).toBeUndefined();
	});

	it('reads the stored language and name', () => {
		const { files } = fakeFiles('{"language":"fr","name":"kitchen"}');

		expect(makeConfigStore(files, PATH).read()).toEqual({ ...CONFIG, language: 'fr' });
	});

	it('reads the stored daemon fields', () => {
		const { files } = fakeFiles(
			'{"audioDevice":"hw:2,0","audioPort":45991,"clockPort":45990,"logLevel":"debug","name":"kitchen","port":45890,"streamLatencyMs":250}',
		);

		expect(makeConfigStore(files, PATH).read()).toEqual({
			...CONFIG,
			audioDevice: 'hw:2,0',
			audioPort: 45991,
			clockPort: 45990,
			logLevel: 'debug',
			port: 45890,
			streamLatencyMs: 250,
		});
	});

	it('falls back per field rather than rejecting the whole file', () => {
		const { files } = fakeFiles('{"language":"martian"}');

		expect(makeConfigStore(files, PATH).read()).toEqual({ ...CONFIG, name: '' });
	});

	it('falls back on a port that could not be bound', () => {
		for (const port of ['"45890"', '45890.5', '0', '70000']) {
			const { files } = fakeFiles(`{"name":"kitchen","port":${port}}`);

			expect(makeConfigStore(files, PATH).read()?.port).toBe(DEFAULT_PORT);
		}
	});

	it('falls back on a clock port that could not be bound', () => {
		for (const port of ['"45990"', '45990.5', '0', '70000']) {
			const { files } = fakeFiles(`{"clockPort":${port},"name":"kitchen"}`);

			expect(makeConfigStore(files, PATH).read()?.clockPort).toBe(DEFAULT_CLOCK_PORT);
		}
	});

	it('falls back on an audio port that could not be bound', () => {
		for (const port of ['"45991"', '45991.5', '0', '70000']) {
			const { files } = fakeFiles(`{"audioPort":${port},"name":"kitchen"}`);

			expect(makeConfigStore(files, PATH).read()?.audioPort).toBe(DEFAULT_AUDIO_PORT);
		}
	});

	it('falls back on a stream latency that is not a whole number of milliseconds above zero', () => {
		for (const latency of ['"250"', '250.5', '0', '-250']) {
			const { files } = fakeFiles(`{"name":"kitchen","streamLatencyMs":${latency}}`);

			expect(makeConfigStore(files, PATH).read()?.streamLatencyMs).toBe(DEFAULT_STREAM_LATENCY_MS);
		}
	});

	it('reads whatever media cache size the operator set, decimals included', () => {
		for (const size of [1, 1.5, 20]) {
			const { files } = fakeFiles(`{"mediaCacheGb":${size},"name":"kitchen"}`);

			expect(makeConfigStore(files, PATH).read()?.mediaCacheGb).toBe(size);
		}
	});

	it('falls back on a media cache size that is not a number above zero', () => {
		for (const size of ['"3"', '0', '-1', 'null']) {
			const { files } = fakeFiles(`{"mediaCacheGb":${size},"name":"kitchen"}`);

			expect(makeConfigStore(files, PATH).read()?.mediaCacheGb).toBe(DEFAULT_MEDIA_CACHE_GB);
		}
	});

	it('reads a bind address that names one interface', () => {
		const { files } = fakeFiles('{"bindAddress":"192.168.1.42","name":"kitchen"}');

		expect(makeConfigStore(files, PATH).read()?.bindAddress).toBe('192.168.1.42');
	});

	it('falls back on a bind address that is not one', () => {
		for (const address of ['"localhost"', '"192.168.1"', '"192.168.1.256"', '"::1"', '45889']) {
			const { files } = fakeFiles(`{"bindAddress":${address},"name":"kitchen"}`);

			expect(makeConfigStore(files, PATH).read()?.bindAddress).toBe(DEFAULT_BIND_ADDRESS);
		}
	});

	it('falls back on an unrecognised log level', () => {
		const { files } = fakeFiles('{"logLevel":"chatty","name":"kitchen"}');

		expect(makeConfigStore(files, PATH).read()?.logLevel).toBe(DEFAULT_LOG_LEVEL);
	});

	it('reads the networks and single addresses the operator allows', () => {
		const { files } = fakeFiles(
			'{"allowedNetworks":["192.168.1.0/24","203.0.113.7","0.0.0.0/0"],"name":"kitchen"}',
		);

		expect(makeConfigStore(files, PATH).read()?.allowedNetworks).toEqual([
			'192.168.1.0/24',
			'203.0.113.7',
			'0.0.0.0/0',
		]);
	});

	it('reads an empty list of allowed networks as it is', () => {
		const { files } = fakeFiles('{"allowedNetworks":[],"name":"kitchen"}');

		expect(makeConfigStore(files, PATH).read()?.allowedNetworks).toEqual([]);
	});

	it('falls back to the default networks when any entry is not an IPv4 network', () => {
		for (const networks of [
			'"192.168.0.0/16"',
			'null',
			'["192.168.0.0/16",7]',
			'["192.168.0.0/33"]',
			'["192.168.0.0/08"]',
			'["192.168.0.0/"]',
			'["192.168.0"]',
			'["192.168.0.256"]',
			'["010.0.0.0/8"]',
			'[" 10.0.0.0/8"]',
			'["fd00::/8"]',
			'["192.168.0.0/16","::1"]',
		]) {
			const { files } = fakeFiles(`{"allowedNetworks":${networks},"name":"kitchen"}`);

			expect(makeConfigStore(files, PATH).read()?.allowedNetworks).toEqual(
				DEFAULT_ALLOWED_NETWORKS,
			);
		}
	});

	it('falls back to the default networks when the list is longer than the player holds', () => {
		const networks = Array.from(
			{ length: MAX_ALLOWED_NETWORKS + 1 },
			(_, index) => `10.0.0.${index}`,
		);
		const { files } = fakeFiles(JSON.stringify({ allowedNetworks: networks, name: 'kitchen' }));

		expect(makeConfigStore(files, PATH).read()?.allowedNetworks).toEqual(DEFAULT_ALLOWED_NETWORKS);
	});

	it('respects a data directory the operator has set by hand', () => {
		const { files } = fakeFiles('{"dataDir":"/mnt/usb/atolla","language":"en","name":"kitchen"}');

		expect(makeConfigStore(files, PATH).read()?.dataDir).toBe('/mnt/usb/atolla');
	});

	it('reads a media cache directory the operator has set apart from the data directory', () => {
		const { files } = fakeFiles(
			'{"dataDir":"/var/lib/atolla","mediaCacheDir":"/srv/atolla-cache","name":"kitchen"}',
		);

		expect(makeConfigStore(files, PATH).read()?.mediaCacheDir).toBe('/srv/atolla-cache');
	});

	it('keeps the media cache inside the data directory when none is set', () => {
		const { files } = fakeFiles('{"dataDir":"/srv/atolla","name":"kitchen"}');

		expect(makeConfigStore(files, PATH).read()?.mediaCacheDir).toBe('/srv/atolla/media');
	});

	it('falls back to the media directory inside the data directory on a media cache directory that is not one', () => {
		for (const directory of ['""', '3', 'null', '["/srv/atolla-cache"]']) {
			const { files } = fakeFiles(
				`{"dataDir":"/srv/atolla","mediaCacheDir":${directory},"name":"kitchen"}`,
			);

			expect(makeConfigStore(files, PATH).read()?.mediaCacheDir).toBe('/srv/atolla/media');
		}
	});

	it('reports a file that exists but cannot be parsed', () => {
		const { files } = fakeFiles('not json');

		try {
			makeConfigStore(files, PATH).read();
		} catch (error) {
			expect(isErrorConst(error) && error.err === CLI_ERROR.err).toBe(true);
			expect(isErrorConst(error) && error.detail).toContain(PATH);
			return;
		}

		throw new Error('expected a cli error');
	});
});

describe('makeConfigStore write', () => {
	it('creates every level of the containing directory before writing', () => {
		const { directories, files } = fakeFiles();

		makeConfigStore(files, PATH).write({ ...CONFIG, name: 'living room' });

		expect(directories).toEqual(['/etc', '/etc/atolla']);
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

		makeConfigStore(files, PATH).write({ ...CONFIG, name: 'hall' });

		expect(written[0][1].endsWith('\n')).toBe(true);
	});
});

describe('mediaCacheBytes', () => {
	it('counts a gigabyte as a thousand million bytes, as disks are sold', () => {
		expect(mediaCacheBytes({ ...CONFIG, mediaCacheGb: 1.5 })).toBe(1_500_000_000);
	});
});

describe('readPort', () => {
	it('accepts a port a socket could bind', () => {
		expect(readPort('45890')).toBe(45890);
	});

	it('rejects anything that is not a whole number in range, naming the value', () => {
		for (const value of ['', 'http', '45890.5', '0', '65536']) {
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

import { describe, expect, it } from 'bun:test';
import { isErrorConst } from 'atolla_core/src/utils/Errors';
import Strings from 'atolla_headless/src/Strings';
import { CLI_ERROR } from './commands/Errors';
import { chooseConfig, type Paths, systemPaths, userPaths } from './Paths';

const SYSTEM: Paths = systemPaths('linux-aarch64');
const USER: Paths = {
	configPath: '/home/kitchen/.config/atolla/player.json',
	dataDir: '/home/kitchen/.local/share/atolla',
	mediaCacheDir: '/home/kitchen/.cache/atolla',
};

function environment(variables: Record<string, string>) {
	return (name: string): string | undefined => variables[name];
}

function choose(
	options: Partial<Parameters<typeof chooseConfig>[0]> & {
		existing?: Array<string>;
	},
) {
	const existing = options.existing ?? [];

	return chooseConfig({
		command: 'run',
		configFlag: undefined,
		exists: (path) => existing.includes(path),
		system: SYSTEM,
		systemFlag: false,
		user: USER,
		...options,
	});
}

describe('systemPaths', () => {
	it('keeps a Linux install under /etc, /var/lib and /var/cache', () => {
		for (const platform of [
			'linux-aarch64',
			'linux-x86_64',
		]) {
			expect(systemPaths(platform)).toEqual({
				configPath: '/etc/atolla/player.json',
				dataDir: '/var/lib/atolla',
				mediaCacheDir: '/var/cache/atolla',
			});
		}
	});

	it('keeps a macOS install under /Library', () => {
		expect(systemPaths('macos-aarch64')).toEqual({
			configPath: '/Library/Application Support/atolla/player.json',
			dataDir: '/Library/Application Support/atolla/data',
			mediaCacheDir: '/Library/Caches/atolla',
		});
	});
});

describe('userPaths', () => {
	it('keeps a Linux install in the XDG directories under the home directory', () => {
		expect(
			userPaths(
				'linux-x86_64',
				environment({
					HOME: '/home/kitchen',
				}),
			),
		).toEqual(USER);
	});

	it('follows the XDG variables a Linux user has set', () => {
		const paths = userPaths(
			'linux-x86_64',
			environment({
				HOME: '/home/kitchen',
				XDG_CACHE_HOME: '/scratch/cache',
				XDG_CONFIG_HOME: '/srv/config',
				XDG_DATA_HOME: '/srv/data',
			}),
		);

		expect(paths).toEqual({
			configPath: '/srv/config/atolla/player.json',
			dataDir: '/srv/data/atolla',
			mediaCacheDir: '/scratch/cache/atolla',
		});
	});

	it('ignores an XDG variable that is empty or relative, as the spec says', () => {
		const paths = userPaths(
			'linux-x86_64',
			environment({
				HOME: '/home/kitchen',
				XDG_CACHE_HOME: '',
				XDG_CONFIG_HOME: 'config',
				XDG_DATA_HOME: './data',
			}),
		);

		expect(paths).toEqual(USER);
	});

	it('keeps a macOS install under the home directory Library', () => {
		expect(
			userPaths(
				'macos-aarch64',
				environment({
					HOME: '/Users/kitchen',
					XDG_DATA_HOME: '/srv',
				}),
			),
		).toEqual({
			configPath: '/Users/kitchen/Library/Application Support/atolla/player.json',
			dataDir: '/Users/kitchen/Library/Application Support/atolla/data',
			mediaCacheDir: '/Users/kitchen/Library/Caches/atolla',
		});
	});

	it('has no per-user paths without an absolute home directory', () => {
		const homeless: Array<Record<string, string>> = [
			{},
			{
				HOME: '',
			},
			{
				HOME: 'kitchen',
			},
		];

		for (const variables of homeless) {
			expect(userPaths('linux-x86_64', environment(variables))).toBeUndefined();
		}
	});
});

describe('chooseConfig', () => {
	it('creates your own config with your own paths when init is given neither flag', () => {
		expect(
			choose({
				command: 'init',
			}),
		).toEqual({
			configPath: USER.configPath,
			paths: USER,
			searched: [
				USER.configPath,
			],
		});
	});

	it('creates the system config with the system paths when init is given --system', () => {
		expect(
			choose({
				command: 'init',
				systemFlag: true,
			}),
		).toEqual({
			configPath: SYSTEM.configPath,
			paths: SYSTEM,
			searched: [
				SYSTEM.configPath,
			],
		});
	});

	it('writes into the file --config names, with the paths --system picks', () => {
		expect(
			choose({
				command: 'init',
				configFlag: '/srv/player.json',
			}),
		).toEqual({
			configPath: '/srv/player.json',
			paths: USER,
			searched: [
				'/srv/player.json',
			],
		});
		expect(
			choose({
				command: 'init',
				configFlag: '/srv/player.json',
				systemFlag: true,
			}),
		).toEqual({
			configPath: '/srv/player.json',
			paths: SYSTEM,
			searched: [
				'/srv/player.json',
			],
		});
	});

	it('refuses to create your own config when there is no home directory to put it in', () => {
		for (const configFlag of [
			undefined,
			'/srv/player.json',
		]) {
			try {
				choose({
					command: 'init',
					configFlag,
					user: undefined,
				});
			} catch (error) {
				expect(isErrorConst(error) && error.err === CLI_ERROR.err).toBe(true);
				expect(isErrorConst(error) && error.detail).toBe(Strings.errorHomeUnset());
				continue;
			}

			throw new Error('expected init to be refused');
		}
	});

	it('reads the file --config names, whatever else exists', () => {
		const choice = choose({
			configFlag: '/srv/player.json',
			existing: [
				USER.configPath,
				SYSTEM.configPath,
			],
		});

		expect(choice.configPath).toBe('/srv/player.json');
		expect(choice.searched).toEqual([
			'/srv/player.json',
		]);
	});

	it('reads your own config when you have one', () => {
		const choice = choose({
			existing: [
				USER.configPath,
				SYSTEM.configPath,
			],
		});

		expect(choice.configPath).toBe(USER.configPath);
	});

	it('reads the system config when you have none, having looked in both', () => {
		for (const existing of [
			[
				SYSTEM.configPath,
			],
			[],
		]) {
			const choice = choose({
				existing,
			});

			expect(choice.configPath).toBe(SYSTEM.configPath);
			expect(choice.searched).toEqual([
				USER.configPath,
				SYSTEM.configPath,
			]);
		}
	});

	it('reads only the system config without a home directory', () => {
		const choice = choose({
			existing: [],
			user: undefined,
		});

		expect(choice.configPath).toBe(SYSTEM.configPath);
		expect(choice.searched).toEqual([
			SYSTEM.configPath,
		]);
	});
});

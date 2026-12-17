import Strings from 'atolla_headless/src/Strings';
import { CLI_ERROR } from './commands/Errors';

export interface Paths {
	configPath: string;
	dataDir: string;
	mediaCacheDir: string;
}

export interface ConfigChoice {
	configPath: string;
	paths: Paths;
	searched: ReadonlyArray<string>;
}

export type Environment = (name: string) => string | undefined;

const LINUX_SYSTEM: Paths = {
	configPath: '/etc/atolla/player.json',
	dataDir: '/var/lib/atolla',
	mediaCacheDir: '/var/cache/atolla',
};

const MACOS_SYSTEM: Paths = {
	configPath: '/Library/Application Support/atolla/player.json',
	dataDir: '/Library/Application Support/atolla/data',
	mediaCacheDir: '/Library/Caches/atolla',
};

export function systemPaths(platform: string): Paths {
	return platform.startsWith('macos-') ? MACOS_SYSTEM : LINUX_SYSTEM;
}

export function userPaths(platform: string, environment: Environment): Paths | undefined {
	const home = absolute(environment('HOME'));
	if (home === undefined) {
		return undefined;
	}

	if (platform.startsWith('macos-')) {
		return {
			configPath: `${home}/Library/Application Support/atolla/player.json`,
			dataDir: `${home}/Library/Application Support/atolla/data`,
			mediaCacheDir: `${home}/Library/Caches/atolla`,
		};
	}

	const config = absolute(environment('XDG_CONFIG_HOME')) ?? `${home}/.config`;
	const data = absolute(environment('XDG_DATA_HOME')) ?? `${home}/.local/share`;
	const cache = absolute(environment('XDG_CACHE_HOME')) ?? `${home}/.cache`;

	return {
		configPath: `${config}/atolla/player.json`,
		dataDir: `${data}/atolla`,
		mediaCacheDir: `${cache}/atolla`,
	};
}

export function chooseConfig(options: {
	command: string | undefined;
	configFlag: string | undefined;
	exists: (path: string) => boolean;
	system: Paths;
	systemFlag: boolean;
	user: Paths | undefined;
}): ConfigChoice {
	const { command, configFlag, exists, system, systemFlag, user } = options;

	if (command === 'init') {
		const paths = systemFlag ? system : user;
		if (paths === undefined) {
			throw CLI_ERROR.withDetail(Strings.errorHomeUnset());
		}

		const configPath = configFlag ?? paths.configPath;
		return {
			configPath,
			paths,
			searched: [
				configPath,
			],
		};
	}

	const paths = user ?? system;

	if (configFlag !== undefined) {
		return {
			configPath: configFlag,
			paths,
			searched: [
				configFlag,
			],
		};
	}

	if (user === undefined) {
		return {
			configPath: system.configPath,
			paths,
			searched: [
				system.configPath,
			],
		};
	}

	if (exists(user.configPath)) {
		return {
			configPath: user.configPath,
			paths,
			searched: [
				user.configPath,
			],
		};
	}

	return {
		configPath: system.configPath,
		paths,
		searched: [
			user.configPath,
			system.configPath,
		],
	};
}

function absolute(path: string | undefined): string | undefined {
	return path?.startsWith('/') ? path : undefined;
}

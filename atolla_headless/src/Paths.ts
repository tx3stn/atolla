export interface Paths {
	configPath: string;
	dataDir: string;
	mediaCacheDir: string;
}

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

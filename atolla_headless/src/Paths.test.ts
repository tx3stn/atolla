import { describe, expect, it } from 'bun:test';
import { systemPaths } from './Paths';

describe('systemPaths', () => {
	it('keeps a Linux install under /etc, /var/lib and /var/cache', () => {
		for (const platform of ['linux-aarch64', 'linux-x86_64']) {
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

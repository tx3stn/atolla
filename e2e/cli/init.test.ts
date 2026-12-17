import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Cli } from './cli';

describe('atolla init', () => {
	let dir: string;
	let configPath: string;
	let cli: Cli;

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'atolla-cli-'));
		// nested, so "the parent directory does not exist" is the default posture rather than a special case
		configPath = join(dir, 'etc', 'player.json');
		cli = new Cli({
			config: configPath,
		});
	});

	afterEach(() => {
		rmSync(dir, {
			force: true,
			recursive: true,
		});
	});

	it('creates the config when its parent directory does not exist', () => {
		const result = cli.init('--name', 'Kitchen');

		expect(result.code).toBe(0);
		expect(existsSync(configPath)).toBe(true);
	});

	it('records the name and language it was given', () => {
		cli.init('--name', 'Kitchen', '--language', 'fr');

		const written = JSON.parse(readFileSync(configPath, 'utf8'));
		expect(written.name).toBe('Kitchen');
		expect(written.language).toBe('fr');
	});

	it('refuses to overwrite an existing config, leaving it untouched', () => {
		cli.init('--name', 'Kitchen');
		const before = readFileSync(configPath, 'utf8');

		const result = cli.init('--name', 'Bedroom');

		expect(result.code).toBe(1);
		expect(result.stdout).toContain(configPath);
		expect(readFileSync(configPath, 'utf8')).toBe(before);
	});

	it('creates your own config under your home directory without --config, and finds it again', () => {
		const own = new Cli({
			home: dir,
		});
		const ownConfig =
			process.platform === 'darwin'
				? join(dir, 'Library', 'Application Support', 'atolla', 'player.json')
				: join(dir, '.config', 'atolla', 'player.json');

		expect(own.init('--name', 'Kitchen').code).toBe(0);

		const written = JSON.parse(readFileSync(ownConfig, 'utf8'));
		expect(written.dataDir.startsWith(dir)).toBe(true);
		expect(written.mediaCacheDir.startsWith(dir)).toBe(true);
		expect(own.config().stdout).toContain(ownConfig);
	});

	it('rejects an unknown language and writes nothing', () => {
		const result = cli.init('--name', 'Kitchen', '--language', 'xx');

		expect(result.code).toBe(1);
		expect(result.stdout).toContain('xx');
		expect(existsSync(configPath)).toBe(false);
	});
});

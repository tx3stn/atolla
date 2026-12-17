import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Cli, pairingCode, playerConfig } from './cli';

describe('atolla pair', () => {
	let dir: string;
	let dataDir: string;
	let configPath: string;
	let cli: Cli;

	function writeConfig(extra: Record<string, unknown> = {}): void {
		mkdirSync(dirname(configPath), {
			recursive: true,
		});
		writeFileSync(
			configPath,
			playerConfig({
				dataDir,
				language: 'en',
				mediaCacheDir: join(dataDir, 'media'),
				name: 'Kitchen',
				...extra,
			}),
		);
	}

	function urlFrom(stdout: string): string | undefined {
		return stdout.match(/^ url: (.+)$/m)?.[1];
	}

	function storedCode(): string {
		return JSON.parse(readFileSync(join(dataDir, 'pairing', 'code'), 'utf8')).code;
	}

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'atolla-cli-'));
		dataDir = join(dir, 'data');
		configPath = join(dir, 'etc', 'player.json');
		cli = new Cli({
			config: configPath,
		});
		writeConfig();
	});

	afterEach(() => {
		rmSync(dir, {
			force: true,
			recursive: true,
		});
	});

	it('mints a code into a data directory that does not exist yet', () => {
		expect(existsSync(dataDir)).toBe(false);

		const result = cli.pair();

		expect(result.code).toBe(0);
		expect(existsSync(join(dataDir, 'pairing', 'code'))).toBe(true);
	});

	it('prints the code it stored', () => {
		const result = cli.pair();

		expect(pairingCode(result.stdout)).toBe(storedCode());
		expect(storedCode()).toMatch(/^\d{8}$/);
	});

	it('prints a reachable url beside the code', () => {
		expect(urlFrom(cli.pair().stdout)).toMatch(
			/^http:\/\/(?!0\.0\.0\.0)(\d{1,3}\.){3}\d{1,3}:45889$/,
		);
	});

	it('prints the configured bind address when it names one interface', () => {
		writeConfig({
			bindAddress: '127.0.0.1',
			port: 45993,
		});

		expect(urlFrom(cli.pair().stdout)).toBe('http://127.0.0.1:45993');
	});

	it('makes a new code each time', () => {
		const first = pairingCode(cli.pair().stdout);

		expect(pairingCode(cli.pair().stdout)).not.toBe(first);
	});

	it('makes a new code with --reset', () => {
		const before = pairingCode(cli.pair().stdout);

		const result = cli.pair('--reset');

		expect(result.code).toBe(0);
		expect(pairingCode(result.stdout)).not.toBe(before);
	});

	it('rotates again when the pairing directory already exists', () => {
		cli.pair();
		const first = cli.pair('--reset');
		const second = cli.pair('--reset');

		expect(first.code).toBe(0);
		expect(second.code).toBe(0);
		expect(pairingCode(second.stdout)).not.toBe(pairingCode(first.stdout));
	});
});

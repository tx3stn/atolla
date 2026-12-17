import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { CacheWindowHeld } from 'atolla_sync/src/api/generated';
import { PlayerClient } from 'atolla_sync/src/api/PlayerClient';
import { SpeakerSigner } from 'atolla_sync/src/api/SpeakerSigner';
import { Cli, type Daemon, pairingCode, playerConfig } from './cli';
import { controllerCrypto } from './controller-crypto';
import { putCacheWindow, putMedia } from './media';
import { pairedToken } from './paired';
import { FetchTransport } from './transport';

// away from the 45889 default and from the sibling suites, so neither a daemon left running on
// this machine nor another spec can make these pass
const PORT = 45995;
const AUDIO_PORT = 45985;
const CLOCK_PORT = 45965;

const BASE_URL = `http://127.0.0.1:${PORT}`;

const CACHE_BYTES = 1000;

describe('media cache', () => {
	let daemon: Daemon;
	let dataDir: string;
	let dir: string;
	let token: string;

	beforeEach(async () => {
		dir = mkdtempSync(join(tmpdir(), 'atolla-cli-'));
		dataDir = join(dir, 'data');
		const configPath = join(dir, 'etc', 'player.json');

		mkdirSync(dirname(configPath), {
			recursive: true,
		});
		writeFileSync(
			configPath,
			playerConfig({
				audioPort: AUDIO_PORT,
				bindAddress: '127.0.0.1',
				clockPort: CLOCK_PORT,
				dataDir,
				language: 'en',
				mediaCacheDir: join(dataDir, 'media'),
				mediaCacheGb: CACHE_BYTES / 1_000_000_000,
				name: 'Kitchen',
				port: PORT,
			}),
		);

		const cli = new Cli({
			config: configPath,
		});
		const code = pairingCode(cli.pair().stdout);
		daemon = await cli.run();

		const client = new PlayerClient(
			BASE_URL,
			new FetchTransport(),
			new SpeakerSigner(controllerCrypto, Date.now),
			controllerCrypto,
		);
		token = await pairedToken(client, code);
	});

	afterEach(async () => {
		await daemon.stop();
		rmSync(dir, {
			force: true,
			recursive: true,
		});
	});

	it('keeps the file in the media directory under its track id', async () => {
		const bytes = new Uint8Array([
			1,
			2,
			3,
			4,
			5,
		]);
		await putCacheWindow(BASE_URL, token, {
			trackIds: [
				'track-1',
			],
		});

		const answer = await putMedia(BASE_URL, token, 'track-1', bytes);

		expect(answer.status).toBe(201);
		expect(new Uint8Array(readFileSync(join(dataDir, 'media', 'track-1')))).toEqual(bytes);
	});

	it('refuses a file larger than the media cache set in the config file', async () => {
		await putCacheWindow(BASE_URL, token, {
			trackIds: [
				'track-1',
			],
		});

		const answer = await putMedia(BASE_URL, token, 'track-1', new Uint8Array(CACHE_BYTES + 1));

		expect(answer.status).toBe(413);
	});

	it('deletes the tracks a new window drops and answers which of its tracks it holds', async () => {
		await putCacheWindow(BASE_URL, token, {
			trackIds: [
				'track-1',
				'track-2',
			],
		});
		await putMedia(
			BASE_URL,
			token,
			'track-1',
			new Uint8Array([
				1,
			]),
		);
		await putMedia(
			BASE_URL,
			token,
			'track-2',
			new Uint8Array([
				2,
			]),
		);

		const answer = await putCacheWindow(BASE_URL, token, {
			trackIds: [
				'track-2',
				'track-3',
			],
		});

		expect(answer.status).toBe(200);
		expect((await answer.json()) as CacheWindowHeld).toEqual({
			held: [
				'track-2',
			],
		});
		expect(existsSync(join(dataDir, 'media', 'track-1'))).toBe(false);
	});
});

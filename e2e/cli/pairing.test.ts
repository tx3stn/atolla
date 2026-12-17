import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { type PairingOutcome, pairController } from 'atolla_sync/src/api/ControllerPairing';
import type { Hello } from 'atolla_sync/src/api/generated';
import { PlayerClient } from 'atolla_sync/src/api/PlayerClient';
import { SpeakerSigner } from 'atolla_sync/src/api/SpeakerSigner';
import { Cli, type Daemon, pairingCode, playerConfig } from './cli';
import { controllerCrypto } from './controller-crypto';
import { FetchTransport } from './transport';

// away from the 45889 default and from run.test.ts, so neither a daemon left running on this
// machine nor a sibling suite can make these pass
const PORT = 45992;
const AUDIO_PORT = 45982;
const CLOCK_PORT = 45962;

interface PairedController {
	controllerId: string;
	controllerName: string;
	pairedAt: number;
	token: string;
}

describe('POST /pair', () => {
	let cli: Cli;
	let client: PlayerClient;
	let code: string;
	let daemon: Daemon;
	let dataDir: string;
	let dir: string;
	let playerId: string;

	function controllers(): Array<PairedController> {
		return JSON.parse(pairingFile('controllers')) as Array<PairedController>;
	}

	function pair(
		overrides: Partial<{
			code: string;
			controllerId: string;
			controllerName: string;
		}> = {},
	): Promise<PairingOutcome> {
		return pairController(client, controllerCrypto, {
			code,
			controllerId: 'phone-1',
			controllerName: 'pixel 8',
			playerId,
			...overrides,
		});
	}

	function pairingFile(name: string): string {
		return readFileSync(join(dataDir, 'pairing', name), 'utf8');
	}

	async function tokenFrom(pairing: Promise<PairingOutcome>): Promise<string> {
		const outcome = await pairing;
		if (outcome.kind !== 'paired') {
			throw new Error(`expected to pair, got ${JSON.stringify(outcome)}`);
		}

		return outcome.token;
	}

	// one digit off the provisioned code, so it cannot collide with it the way a literal might
	function wrongCode(): string {
		return `${(Number(code[0]) + 1) % 10}${code.slice(1)}`;
	}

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
				name: 'Kitchen',
				port: PORT,
			}),
		);

		cli = new Cli({
			config: configPath,
		});
		code = pairingCode(cli.pair().stdout);
		daemon = await cli.run();
		client = new PlayerClient(
			`http://127.0.0.1:${PORT}`,
			new FetchTransport(),
			new SpeakerSigner(controllerCrypto, Date.now),
			controllerCrypto,
		);
		playerId = ((await client.hello()).json as Hello).id;
	});

	afterEach(async () => {
		await daemon.stop();
		rmSync(dir, {
			force: true,
			recursive: true,
		});
	});

	it('pairs a controller holding the provisioned code', async () => {
		expect(await pair()).toEqual({
			kind: 'paired',
			token: expect.stringMatching(/^[0-9a-f]{64}$/),
		});
	});

	it('stores the controller against the same token the controller worked out', async () => {
		const token = await tokenFrom(pair());

		expect(controllers()).toEqual([
			{
				controllerId: 'phone-1',
				controllerName: 'pixel 8',
				pairedAt: expect.any(Number),
				token,
			},
		]);
	});

	it('replaces the record when the same controller pairs again', async () => {
		const first = await tokenFrom(pair());
		const second = await tokenFrom(pair());

		expect(second).not.toBe(first);
		expect(controllers()).toEqual([
			expect.objectContaining({
				token: second,
			}),
		]);
	});

	it('keeps a second controller alongside the first', async () => {
		await pair();
		await pair({
			controllerId: 'phone-2',
			controllerName: 'pixel 9',
		});

		expect(controllers().map((held) => held.controllerId)).toEqual([
			'phone-1',
			'phone-2',
		]);
	});

	it('refuses the token of a forgotten controller without a restart, and keeps the others', async () => {
		const forgotten = await tokenFrom(pair());
		const kept = await tokenFrom(
			pair({
				controllerId: 'phone-2',
				controllerName: 'pixel 9',
			}),
		);

		expect(cli.pair('--forget', 'phone-1').code).toBe(0);
		expect((await client.state(forgotten)).status).toBe(401);
		expect((await client.state(kept)).status).toBe(200);
	});

	it('refuses a wrong code without recording a controller', async () => {
		expect(
			await pair({
				code: wrongCode(),
			}),
		).toEqual({
			kind: 'refused',
			problem: expect.objectContaining({
				code: 'invalid_pairing_code',
				status: 401,
			}),
		});
		expect(existsSync(join(dataDir, 'pairing', 'controllers'))).toBe(false);
	});

	it('refuses a controller name carrying a control character', async () => {
		expect(
			await pair({
				controllerName: '\u001b[2Kkitchen',
			}),
		).toEqual({
			kind: 'refused',
			problem: expect.objectContaining({
				code: 'malformed_body',
				status: 400,
			}),
		});
		expect(existsSync(join(dataDir, 'pairing', 'controllers'))).toBe(false);
	});

	// The curve only advances when an attempt actually reaches the credential, so a throttled
	// caller cannot extend its own block by hammering, nor can a legitimate client retrying.
	it('throttles after three refusals and holds the block without extending it', async () => {
		for (const _ of [
			1,
			2,
			3,
		]) {
			expect(
				await pair({
					code: wrongCode(),
				}),
			).toMatchObject({
				kind: 'refused',
			});
		}

		expect(
			await pair({
				code: wrongCode(),
			}),
		).toEqual({
			kind: 'refused',
			problem: expect.objectContaining({
				code: 'too_many_attempts',
				retryAfterSeconds: 1,
			}),
		});
		expect(
			await pair({
				code: wrongCode(),
			}),
		).toMatchObject({
			problem: {
				retryAfterSeconds: 1,
			},
		});

		await new Promise((resolve) => setTimeout(resolve, 1_100));

		expect(
			await pair({
				code: wrongCode(),
			}),
		).toMatchObject({
			problem: {
				code: 'invalid_pairing_code',
			},
		});
		expect(
			await pair({
				code: wrongCode(),
			}),
		).toMatchObject({
			problem: {
				code: 'too_many_attempts',
				retryAfterSeconds: 2,
			},
		});
	});

	// the gate is in front of the code comparison, so the block is not something a controller can
	// spend a correct code to leave early
	it('refuses even the provisioned code while the caller is blocked', async () => {
		for (const _ of [
			1,
			2,
			3,
		]) {
			await pair({
				code: wrongCode(),
			});
		}

		expect(await pair()).toMatchObject({
			problem: {
				code: 'too_many_attempts',
			},
		});
	});

	// two failures stay under the free allowance, so the pair below is reached rather than blocked.
	// Its own start is the third failure, so uncleared, the next wrong code would answer 429.
	it('clears the failures behind a successful pair', async () => {
		for (const _ of [
			1,
			2,
		]) {
			await pair({
				code: wrongCode(),
			});
		}

		expect(await pair()).toMatchObject({
			kind: 'paired',
		});

		for (const _ of [
			1,
			2,
			3,
		]) {
			expect(
				await pair({
					code: wrongCode(),
				}),
			).toMatchObject({
				problem: {
					code: 'invalid_pairing_code',
				},
			});
		}
	});
});

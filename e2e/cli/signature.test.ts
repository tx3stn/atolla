import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Problem } from 'atolla_sync/src/api/generated';
import { PlayerClient } from 'atolla_sync/src/api/PlayerClient';
import { SpeakerSigner } from 'atolla_sync/src/api/SpeakerSigner';
import { Cli, type Daemon, pairingCode, playerConfig } from './cli';
import { controllerCrypto } from './controller-crypto';
import { pairedToken } from './paired';
import { FetchTransport } from './transport';

// away from the 45889 default and from the sibling suites, so neither a daemon left running on
// this machine nor another spec can make these pass
const PORT = 45997;
const AUDIO_PORT = 45987;
const CLOCK_PORT = 45967;

const BASE_URL = `http://127.0.0.1:${PORT}`;

describe('signed requests', () => {
	let cli: Cli;
	let client: PlayerClient;
	let daemon: Daemon;
	let dir: string;
	let signer: SpeakerSigner;
	let token: string;

	function getState(signature: string): Promise<Response> {
		return fetch(`${BASE_URL}/state`, {
			headers: {
				'Atolla-Signature': signature,
			},
		});
	}

	beforeEach(async () => {
		dir = mkdtempSync(join(tmpdir(), 'atolla-cli-'));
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
				dataDir: join(dir, 'data'),
				language: 'en',
				mediaCacheDir: join(dir, 'data', 'media'),
				name: 'Kitchen',
				port: PORT,
			}),
		);

		cli = new Cli({
			config: configPath,
		});
		const code = pairingCode(cli.pair().stdout);
		daemon = await cli.run();

		signer = new SpeakerSigner(controllerCrypto, Date.now);
		client = new PlayerClient(BASE_URL, new FetchTransport(), signer, controllerCrypto);

		token = await pairedToken(client, code);

		expect((await client.state(token)).status).toBe(200);
	});

	afterEach(async () => {
		await daemon.stop();
		rmSync(dir, {
			force: true,
			recursive: true,
		});
	});

	it('refuses a signed request sent a second time', async () => {
		const signed = signer.sign(BASE_URL, token, 'GET', '/state', '');

		expect((await getState(signed.header)).status).toBe(200);

		const resent = await getState(signed.header);
		const problem = (await resent.json()) as Problem;

		expect(resent.status).toBe(401);
		expect(problem.code).toBe('replayed_request');
	});

	it('answers a request signed before a restart with a refusal the controller can verify, and the client recovers', async () => {
		await daemon.stop();
		daemon = await cli.run();

		const signed = signer.sign(BASE_URL, token, 'GET', '/state', '');
		const stale = await getState(signed.header);
		const problem = (await stale.json()) as Problem;

		expect(stale.status).toBe(401);
		expect(problem.code).toBe('stale_request');
		expect(
			controllerCrypto.verifyStaleRefusal(
				token,
				problem.boot ?? '',
				problem.time ?? 0,
				signed.nonce,
				problem.mac ?? '',
			),
		).toBe(true);

		expect((await client.state(token)).status).toBe(200);
	});
});

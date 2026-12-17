import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Hello, MediaServer, StreamKeyAnswer } from 'atolla_sync/src/api/generated';
import { PlayerClient } from 'atolla_sync/src/api/PlayerClient';
import { SpeakerSigner } from 'atolla_sync/src/api/SpeakerSigner';
import { Cli, type Daemon, pairingCode, playerConfig } from './cli';
import { controllerCrypto } from './controller-crypto';
import { type FakeJellyfin, startJellyfin } from './jellyfin';
import { putCacheWindow, putMedia } from './media';
import { pairedToken } from './paired';
import { type RecordingProxy, startRecordingProxy } from './recording-proxy';
import { FetchTransport } from './transport';

const KITCHEN = {
	audioPort: 45979,
	clockPort: 45978,
	name: 'Kitchen',
	port: 45977,
};
const LOUNGE = {
	audioPort: 45970,
	clockPort: 45969,
	name: 'Lounge',
	port: 45968,
};

const SERVER_ID = '7e0a5b9c2d4f8613';
const USER_ID = 'u1';

interface Speaker {
	client: PlayerClient;
	code: string;
	daemon: Daemon;
	proxy: RecordingProxy;
	token: string;
}

function spaced(code: string): string {
	return `${code.slice(0, 4)} ${code.slice(4)}`;
}

describe('secrets on the control port', () => {
	let dir: string;
	let jellyfin: FakeJellyfin;
	let kitchen: Speaker;
	let lounge: Speaker;

	function credential(): MediaServer {
		return {
			accessToken: jellyfin.tokenFor(USER_ID),
			baseUrl: jellyfin.baseUrl,
			deviceId: `atolla-4f3c9a1de8b27065-${USER_ID}`,
			serverId: SERVER_ID,
			userId: USER_ID,
		};
	}

	function secretsCarried(streamKey?: string): Array<string> {
		const secrets: Array<
			[
				string,
				string,
			]
		> = [
			[
				'kitchen code',
				kitchen.code,
			],
			[
				'kitchen code, spaced',
				spaced(kitchen.code),
			],
			[
				'kitchen token',
				kitchen.token,
			],
			[
				'lounge code',
				lounge.code,
			],
			[
				'lounge code, spaced',
				spaced(lounge.code),
			],
			[
				'lounge token',
				lounge.token,
			],
			[
				'jellyfin token',
				jellyfin.tokenFor(USER_ID),
			],
			...(streamKey === undefined
				? []
				: [
						[
							'stream key',
							streamKey,
						] as [
							string,
							string,
						],
					]),
		];

		return secrets
			.filter(([, secret]) => kitchen.proxy.carries(secret) || lounge.proxy.carries(secret))
			.map(([name]) => name);
	}

	async function start(speaker: typeof KITCHEN): Promise<Speaker> {
		const root = join(dir, speaker.name);
		const configPath = join(root, 'player.json');

		mkdirSync(root, {
			recursive: true,
		});
		writeFileSync(
			configPath,
			playerConfig({
				audioDevice: 'none',
				audioPort: speaker.audioPort,
				bindAddress: '127.0.0.1',
				clockPort: speaker.clockPort,
				dataDir: join(root, 'data'),
				language: 'en',
				mediaCacheDir: join(root, 'data', 'media'),
				name: speaker.name,
				port: speaker.port,
			}),
		);

		const cli = new Cli({
			config: configPath,
		});
		const code = pairingCode(cli.pair().stdout);
		const daemon = await cli.run();
		const proxy = await startRecordingProxy(speaker.port);
		const client = new PlayerClient(
			proxy.baseUrl,
			new FetchTransport(),
			new SpeakerSigner(controllerCrypto, Date.now),
			controllerCrypto,
		);

		return {
			client,
			code,
			daemon,
			proxy,
			token: await pairedToken(client, code),
		};
	}

	beforeEach(async () => {
		jellyfin = startJellyfin([
			USER_ID,
		]);
		dir = mkdtempSync(join(tmpdir(), 'atolla-cli-wire-'));
		kitchen = await start(KITCHEN);
		lounge = await start(LOUNGE);
	});

	afterEach(async () => {
		await kitchen.proxy.stop();
		await lounge.proxy.stop();
		await kitchen.daemon.stop();
		await lounge.daemon.stop();
		await jellyfin.stop();
		rmSync(dir, {
			force: true,
			recursive: true,
		});
	});

	it('shows a Jellyfin token pushed in plain in the recording', async () => {
		const answer = await fetch(`${kitchen.proxy.baseUrl}/media-server`, {
			body: JSON.stringify(credential()),
			headers: {
				'Content-Type': 'application/json',
			},
			method: 'PUT',
		});

		expect(answer.status).toBe(401);
		expect(secretsCarried()).toEqual([
			'jellyfin token',
		]);
	});

	it('pairs without sending the code or the token', () => {
		expect(kitchen.proxy.carries('POST /pair ')).toBe(true);
		expect(kitchen.proxy.carries('POST /pair/confirm ')).toBe(true);
		expect(secretsCarried()).toEqual([]);
	});

	it('seals the Jellyfin token in a provisioning push', async () => {
		const answer = await kitchen.client.mediaServer(kitchen.token, credential());

		expect(answer.status).toBe(200);
		expect(kitchen.proxy.carries('PUT /media-server ')).toBe(true);
		expect(kitchen.proxy.carries('"sealed"')).toBe(true);
		expect(secretsCarried()).toEqual([]);
	});

	it('seals the stream key in its answer', async () => {
		const answer = await kitchen.client.streamKey(kitchen.token);
		const { key } = answer.json as StreamKeyAnswer;

		expect(answer.status).toBe(200);
		expect(key).toMatch(/^[0-9a-f]{64}$/);
		expect(kitchen.proxy.carries('GET /stream-key ')).toBe(true);
		expect(kitchen.proxy.carries('"sealed"')).toBe(true);
		expect(secretsCarried(key)).toEqual([]);
	});

	it('seals the stream key in joinSource', async () => {
		const hello = (await kitchen.client.hello()).json as Hello;
		const { key } = (await kitchen.client.streamKey(kitchen.token)).json as StreamKeyAnswer;

		const answer = await lounge.client.command(lounge.token, {
			command: 'joinSource',
			host: '127.0.0.1',
			key,
			port: hello.audioPort,
		});

		expect(answer.status).toBe(202);
		expect(lounge.proxy.carries('POST /command ')).toBe(true);
		expect(lounge.proxy.carries('"sealed"')).toBe(true);
		expect(secretsCarried(key)).toEqual([]);
	});

	it('uploads a track without sending a secret', async () => {
		await putCacheWindow(kitchen.proxy.baseUrl, kitchen.token, {
			trackIds: [
				'track-1',
			],
		});
		const answer = await putMedia(
			kitchen.proxy.baseUrl,
			kitchen.token,
			'track-1',
			new Uint8Array([
				1,
				2,
				3,
				4,
				5,
			]),
		);

		expect(answer.status).toBe(201);
		expect(kitchen.proxy.carries('PUT /media/track-1 ')).toBe(true);
		expect(kitchen.proxy.carries('Atolla-Signature')).toBe(true);
		expect(secretsCarried()).toEqual([]);
	});
});

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Problem, StateSnapshot, Track } from 'atolla_sync/src/api/generated';
import { PlayerClient } from 'atolla_sync/src/api/PlayerClient';
import { SpeakerSigner } from 'atolla_sync/src/api/SpeakerSigner';
import { Cli, type Daemon, pairingCode, playerConfig } from './cli';
import { controllerCrypto } from './controller-crypto';
import { pairedToken } from './paired';
import { FetchTransport } from './transport';

// away from the 45889 default and from the sibling suites, so neither a daemon left running on
// this machine nor another spec can make these pass
const PORT = 45998;
const AUDIO_PORT = 45988;
const CLOCK_PORT = 45968;

const BASE_URL = `http://127.0.0.1:${PORT}`;

const TRACKS: Array<Track> = [
	{
		duration: 2,
		id: 'tone1',
		name: 'tone one',
	},
];

const PHONE = {
	controllerId: 'phone-1',
	controllerName: 'pixel 8',
};
const TABLET = {
	controllerId: 'tablet-1',
	controllerName: 'lounge tablet',
};

function controller(): PlayerClient {
	return new PlayerClient(
		BASE_URL,
		new FetchTransport(),
		new SpeakerSigner(controllerCrypto, Date.now),
		controllerCrypto,
	);
}

describe('a player that is already in use', () => {
	let daemon: Daemon;
	let dir: string;
	let phone: PlayerClient;
	let phoneToken: string;
	let tablet: PlayerClient;
	let tabletToken: string;

	beforeEach(async () => {
		dir = mkdtempSync(join(tmpdir(), 'atolla-cli-'));
		const configPath = join(dir, 'etc', 'player.json');

		mkdirSync(dirname(configPath), {
			recursive: true,
		});

		writeFileSync(
			configPath,
			playerConfig({
				audioDevice: 'none',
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

		const cli = new Cli({
			config: configPath,
		});
		const code = pairingCode(cli.pair().stdout);
		daemon = await cli.run();

		phone = controller();
		tablet = controller();
		phoneToken = await pairedToken(phone, code, PHONE);
		tabletToken = await pairedToken(tablet, code, TABLET);
	});

	afterEach(async () => {
		await daemon.stop();
		rmSync(dir, {
			force: true,
			recursive: true,
		});
	});

	it('is driven by nobody once started, then by the first controller to use it', async () => {
		const started = (await phone.state(phoneToken)).json as StateSnapshot;

		await phone.command(phoneToken, {
			command: 'setQueue',
			trackIndex: 0,
			tracks: TRACKS,
		});
		const used = (await tablet.state(tabletToken)).json as StateSnapshot;

		expect(started.members[0]?.driver).toBeUndefined();
		expect(used.members[0]?.driver).toEqual(PHONE);
	});

	it("refuses another controller's command, naming the one driving it", async () => {
		await phone.command(phoneToken, {
			command: 'setQueue',
			trackIndex: 0,
			tracks: TRACKS,
		});

		const refused = await tablet.command(tabletToken, {
			command: 'pause',
		});

		expect(refused.status).toBe(409);
		expect(refused.json as Problem).toMatchObject({
			code: 'player_taken',
			controllerName: PHONE.controllerName,
		});
	});

	it('refuses the stream key to a controller that is not driving it', async () => {
		await phone.command(phoneToken, {
			command: 'setQueue',
			trackIndex: 0,
			tracks: TRACKS,
		});

		const refused = await tablet.streamKey(tabletToken);

		expect(refused.status).toBe(409);
		expect(refused.json as Problem).toMatchObject({
			code: 'player_taken',
		});
	});

	it('hands the player to a controller that takes it over, and refuses the one that had it', async () => {
		await phone.command(phoneToken, {
			command: 'setQueue',
			trackIndex: 0,
			tracks: TRACKS,
		});

		const taken = await tablet.driver(tabletToken);
		const admitted = await tablet.command(tabletToken, {
			command: 'pause',
		});
		const refused = await phone.command(phoneToken, {
			command: 'pause',
		});

		expect(taken.status).toBe(204);
		expect(admitted.status).toBe(202);
		expect(refused.status).toBe(409);
		expect(refused.json as Problem).toMatchObject({
			controllerName: TABLET.controllerName,
		});
	});

	it('answers a long poll with the new driver as soon as the player is taken over', async () => {
		await phone.command(phoneToken, {
			command: 'setQueue',
			trackIndex: 0,
			tracks: TRACKS,
		});
		const { version } = (await phone.state(phoneToken)).json as StateSnapshot;

		const waiting = phone.state(phoneToken, version);
		await tablet.driver(tabletToken);
		const answered = await waiting;

		expect(answered.status).toBe(200);
		expect((answered.json as StateSnapshot).members[0]?.driver).toEqual(TABLET);
	});
});

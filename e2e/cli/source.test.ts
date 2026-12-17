import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Hello, StateSnapshot, StreamKeyAnswer, Track } from 'atolla_sync/src/api/generated';
import { PlayerClient } from 'atolla_sync/src/api/PlayerClient';
import { SpeakerSigner } from 'atolla_sync/src/api/SpeakerSigner';
import { Cli, type Daemon, pairingCode, playerConfig } from './cli';
import { controllerCrypto } from './controller-crypto';
import { pairedToken } from './paired';
import { silence } from './silence';
import { FetchTransport } from './transport';

const KITCHEN = {
	audioPort: 45973,
	clockPort: 45972,
	name: 'Kitchen',
	port: 45971,
};
const LOUNGE = {
	audioPort: 45976,
	clockPort: 45975,
	name: 'Lounge',
	port: 45974,
};

const FIRST: Track = {
	duration: 3,
	id: 'first',
	name: 'first',
};
const LONG: Track = {
	duration: 10,
	id: 'long',
	name: 'long',
};
const TRACKS: Array<Track> = [
	FIRST,
	LONG,
];

const CD: Track = {
	duration: 3,
	id: 'cd',
	name: 'cd',
};
const HI_RES: Track = {
	duration: 6,
	id: 'hi-res',
	name: 'hi-res',
};

const STREAM_LATENCY_MS = 3000;

const TABLET = {
	controllerId: 'tablet-1',
	controllerName: 'lounge tablet',
};

interface Speaker {
	client: PlayerClient;
	code: string;
	daemon: Daemon;
	token: string;
}

describe('joining a source', () => {
	let dir: string;
	let kitchen: Speaker;
	let lounge: Speaker;

	async function start(speaker: typeof KITCHEN): Promise<Speaker> {
		const root = join(dir, speaker.name);
		const configPath = join(root, 'player.json');
		const dataDir = join(root, 'data');

		mkdirSync(dataDir, {
			mode: 0o700,
			recursive: true,
		});
		mkdirSync(join(dataDir, 'media'));

		for (const track of TRACKS) {
			writeFileSync(join(dataDir, 'media', track.id), silence(track.duration));
		}

		writeFileSync(
			join(dataDir, 'media', CD.id),
			silence(CD.duration, {
				bits: 16,
				rate: 44100,
			}),
		);
		writeFileSync(
			join(dataDir, 'media', HI_RES.id),
			silence(HI_RES.duration, {
				bits: 24,
				rate: 96000,
			}),
		);

		writeFileSync(
			configPath,
			playerConfig({
				audioDevice: 'none',
				audioPort: speaker.audioPort,
				bindAddress: '127.0.0.1',
				clockPort: speaker.clockPort,
				dataDir,
				language: 'en',
				mediaCacheDir: join(dataDir, 'media'),
				name: speaker.name,
				port: speaker.port,
				streamLatencyMs: STREAM_LATENCY_MS,
			}),
		);

		const cli = new Cli({
			config: configPath,
		});
		const code = pairingCode(cli.pair().stdout);
		const daemon = await cli.run();
		const client = controller(speaker);
		return {
			client,
			code,
			daemon,
			token: await pairedToken(client, code),
		};
	}

	function controller(speaker: typeof KITCHEN): PlayerClient {
		return new PlayerClient(
			`http://127.0.0.1:${speaker.port}`,
			new FetchTransport(),
			new SpeakerSigner(controllerCrypto, Date.now),
			controllerCrypto,
		);
	}

	async function snapshot(speaker: Speaker): Promise<StateSnapshot> {
		const answer = await speaker.client.state(speaker.token);

		return answer.json as StateSnapshot;
	}

	async function until(
		speaker: Speaker,
		reached: (state: StateSnapshot) => boolean,
		what: string,
	): Promise<StateSnapshot> {
		for (let attempt = 0; attempt < 100; attempt++) {
			const state = await snapshot(speaker);
			if (reached(state)) {
				return state;
			}

			await new Promise((resolve) => setTimeout(resolve, 100));
		}

		throw new Error(`gave up waiting for ${what}`);
	}

	async function joinKitchen(): Promise<void> {
		const hello = (await kitchen.client.hello()).json as Hello;
		const { key } = (await kitchen.client.streamKey(kitchen.token)).json as StreamKeyAnswer;

		await lounge.client.command(lounge.token, {
			command: 'joinSource',
			host: '127.0.0.1',
			key,
			port: hello.audioPort,
		});
	}

	beforeEach(async () => {
		dir = mkdtempSync(join(tmpdir(), 'atolla-cli-source-'));
		kitchen = await start(KITCHEN);
		lounge = await start(LOUNGE);
	});

	afterEach(async () => {
		await kitchen.daemon.stop();
		await lounge.daemon.stop();
		rmSync(dir, {
			force: true,
			recursive: true,
		});
	});

	it('receives audio while its source plays, and plays out what it holds once the source has played its queue', async () => {
		await joinKitchen();

		await kitchen.client.command(kitchen.token, {
			command: 'setQueue',
			tracks: [
				FIRST,
			],
		});

		await until(lounge, (state) => state.members[0].source?.receiving === true, 'audio to arrive');
		await until(kitchen, (state) => !state.playback.isPlaying, 'the kitchen to finish');
		const finished = await snapshot(lounge);
		const after = await until(
			lounge,
			(state) => state.members[0].source?.receiving === false,
			'the audio to run out',
		);

		expect(finished.members[0].source?.receiving).toBe(true);
		expect(after.members[0].source).toEqual({
			host: '127.0.0.1',
			port: KITCHEN.audioPort,
			receiving: false,
		});
	});

	it('stops receiving at once when its source pauses', async () => {
		await joinKitchen();
		await kitchen.client.command(kitchen.token, {
			command: 'setQueue',
			tracks: [
				LONG,
			],
		});
		await until(lounge, (state) => state.members[0].source?.receiving === true, 'audio to arrive');

		const pausedAt = Date.now();
		await kitchen.client.command(kitchen.token, {
			command: 'pause',
		});
		await until(
			lounge,
			(state) => state.members[0].source?.receiving === false,
			'the audio to stop',
		);

		expect(Date.now() - pausedAt).toBeLessThan(STREAM_LATENCY_MS / 2);
	});

	it('stops receiving once another controller takes its source over', async () => {
		await joinKitchen();
		await kitchen.client.command(kitchen.token, {
			command: 'setQueue',
			tracks: [
				LONG,
			],
		});
		await until(lounge, (state) => state.members[0].source?.receiving === true, 'audio to arrive');

		const tablet = controller(KITCHEN);
		await tablet.driver(await pairedToken(tablet, kitchen.code, TABLET));
		await until(
			lounge,
			(state) => state.members[0].source?.receiving === false,
			'the audio to stop',
		);

		expect((await snapshot(kitchen)).playback.isPlaying).toBe(true);
	});

	it('stops playing its own queue when it joins a source', async () => {
		await lounge.client.command(lounge.token, {
			command: 'setQueue',
			tracks: [
				FIRST,
			],
		});
		await until(lounge, (state) => state.playback.isPlaying, 'the lounge to play');

		await joinKitchen();

		const joined = await snapshot(lounge);

		expect(joined.playback.isPlaying).toBe(false);
		expect(joined.members[0].state).toBe('paused');
	});

	it('reports the source it joined, and none once it leaves', async () => {
		await joinKitchen();
		const joined = await snapshot(lounge);

		await lounge.client.command(lounge.token, {
			command: 'joinSource',
		});
		const left = await snapshot(lounge);

		expect(joined.members[0].source?.port).toBe(KITCHEN.audioPort);
		expect(left.members[0].source).toBeUndefined();
	});

	it('keeps receiving across a gapless change of sample rate', async () => {
		await joinKitchen();
		await kitchen.client.command(kitchen.token, {
			command: 'setQueue',
			tracks: [
				CD,
				HI_RES,
			],
		});

		await until(
			kitchen,
			(state) => state.queue.trackIndex === 1 && state.playback.positionMs > 1_000,
			'the kitchen to play into the hi-res track',
		);
		const receiving = await snapshot(lounge);

		expect(receiving.members[0].source?.receiving).toBe(true);
	});
});

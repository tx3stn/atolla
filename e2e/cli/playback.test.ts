import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { StateSnapshot, Track } from 'atolla_sync/src/api/generated';
import { PlayerClient } from 'atolla_sync/src/api/PlayerClient';
import { SpeakerSigner } from 'atolla_sync/src/api/SpeakerSigner';
import { Cli, type Daemon, pairingCode, playerConfig } from './cli';
import { controllerCrypto } from './controller-crypto';
import { putCacheWindow, putMedia } from './media';
import { pairedToken } from './paired';
import { silence } from './silence';
import { FetchTransport } from './transport';

// away from the 45889 default and from the sibling suites, so neither a daemon left running on
// this machine nor another spec can make these pass
const PORT = 45993;
const AUDIO_PORT = 45983;
const CLOCK_PORT = 45963;

const BASE_URL = `http://127.0.0.1:${PORT}`;

// `none` decodes and keeps time without an output device, which is what docker and the runners
// have. Playback still takes its real duration, so the fixtures are short.
const SILENT = 'none';

const TRACKS: Array<Track> = [
	{
		duration: 2,
		id: 'tone1',
		name: 'tone one',
	},
	{
		duration: 2,
		id: 'tone2',
		name: 'tone two',
	},
];

// Longer than any window a test watches, so a track ending cannot be mistaken for the state moving
// on its own.
const UNHURRIED: Track = {
	duration: 30,
	id: 'unhurried',
	name: 'unhurried',
};

const LOOPED: Track = {
	duration: 4,
	id: 'looped',
	name: 'looped',
};

const UPLOADED: Track = {
	duration: 2,
	id: 'uploaded',
	name: 'uploaded',
};

describe('playback', () => {
	let cli: Cli;
	let client: PlayerClient;
	let daemon: Daemon;
	let dir: string;
	let token: string;

	async function snapshot(): Promise<StateSnapshot> {
		const answer = await client.state(token);
		if (answer.status !== 200 || answer.json === undefined || !('playback' in answer.json)) {
			throw new Error(`expected a snapshot, got ${answer.status} ${JSON.stringify(answer.json)}`);
		}

		return answer.json;
	}

	async function until(
		reached: (state: StateSnapshot) => boolean,
		what: string,
	): Promise<StateSnapshot> {
		for (let attempt = 0; attempt < 100; attempt++) {
			const state = await snapshot();
			if (reached(state)) {
				return state;
			}

			await new Promise((resolve) => setTimeout(resolve, 100));
		}

		throw new Error(`gave up waiting for ${what}`);
	}

	beforeEach(async () => {
		dir = mkdtempSync(join(tmpdir(), 'atolla-cli-'));
		const dataDir = join(dir, 'data');
		const configPath = join(dir, 'etc', 'player.json');

		mkdirSync(dirname(configPath), {
			recursive: true,
		});
		mkdirSync(dataDir, {
			mode: 0o700,
		});
		mkdirSync(join(dataDir, 'media'));

		for (const track of TRACKS) {
			writeFileSync(join(dataDir, 'media', track.id), silence(track.duration));
		}

		writeFileSync(join(dataDir, 'media', UNHURRIED.id), silence(UNHURRIED.duration));
		writeFileSync(join(dataDir, 'media', LOOPED.id), silence(LOOPED.duration));

		writeFileSync(
			configPath,
			playerConfig({
				audioDevice: SILENT,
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
		const code = pairingCode(cli.pair().stdout);
		daemon = await cli.run();
		client = new PlayerClient(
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

	it('plays the queue it is given and reports the position moving', async () => {
		await client.command(token, {
			command: 'setQueue',
			trackIndex: 0,
			tracks: TRACKS,
		});
		await client.command(token, {
			command: 'play',
		});

		const playing = await until((state) => state.playback.positionMs > 0, 'the position to move');

		expect(playing.playback.isPlaying).toBe(true);
		expect(playing.queue.trackIndex).toBe(0);
	});

	it('is no longer assigned after a restart, though it restores the queue it held', async () => {
		expect((await snapshot()).members[0]?.assigned).toBe(false);

		await client.command(token, {
			command: 'setQueue',
			trackIndex: 0,
			tracks: TRACKS,
		});
		expect((await snapshot()).members[0]?.assigned).toBe(true);

		await daemon.stop();
		daemon = await cli.run();

		const restarted = await snapshot();
		expect(restarted.queue.tracks.map((track) => track.id)).toEqual(
			TRACKS.map((track) => track.id),
		);
		expect(restarted.members[0]?.assigned).toBe(false);
	});

	it('moves to the next track when one finishes', async () => {
		await client.command(token, {
			command: 'setQueue',
			trackIndex: 0,
			tracks: TRACKS,
		});
		await client.command(token, {
			command: 'play',
		});

		const advanced = await until((state) => state.queue.trackIndex === 1, 'the track to finish');

		expect(advanced.members[0].state).toBe('playing');
	});

	it('keeps playing the track again on repeat-one', async () => {
		await client.command(token, {
			command: 'setQueue',
			trackIndex: 0,
			tracks: [
				LOOPED,
			],
		});
		await client.command(token, {
			command: 'setLoopMode',
			loopMode: 'track',
		});
		await client.command(token, {
			command: 'play',
		});

		await until((state) => state.playback.positionMs > 2_000, 'the track to near its end');
		await until((state) => state.playback.positionMs < 1_000, 'the track to start again');
		await until((state) => state.playback.positionMs > 2_000, 'the repeat to near its end');

		const again = await until(
			(state) => state.playback.positionMs < 1_000,
			'the repeat to start again',
		);

		expect(again.playback.isPlaying).toBe(true);
		expect(again.queue.trackIndex).toBe(0);
	});

	it('waits for a track whose file has not arrived, then plays it once it is uploaded', async () => {
		await client.command(token, {
			command: 'setQueue',
			trackIndex: 0,
			tracks: [
				UPLOADED,
				TRACKS[0],
			],
		});
		await client.command(token, {
			command: 'play',
		});
		await new Promise((resolve) => setTimeout(resolve, 1_000));

		const waiting = await snapshot();

		expect(waiting.queue.trackIndex).toBe(0);
		expect(waiting.playback.positionMs).toBe(0);

		await putCacheWindow(BASE_URL, token, {
			trackIds: [
				UPLOADED.id,
				TRACKS[0].id,
			],
		});
		await putMedia(BASE_URL, token, UPLOADED.id, new Uint8Array(silence(UPLOADED.duration)));

		const playing = await until((state) => state.playback.positionMs > 0, 'the upload to play');

		expect(playing.queue.trackIndex).toBe(0);
	});

	it('pauses where it was asked to', async () => {
		await client.command(token, {
			command: 'setQueue',
			trackIndex: 0,
			tracks: TRACKS,
		});
		await client.command(token, {
			command: 'play',
		});
		await until((state) => state.playback.positionMs > 0, 'the position to move');
		await client.command(token, {
			command: 'pause',
		});

		const paused = await until((state) => !state.playback.isPlaying, 'playback to pause');

		expect(paused.playback.positionMs).toBeGreaterThan(0);
	});

	it('leaves a long poll waiting while a track plays', async () => {
		await client.command(token, {
			command: 'setQueue',
			trackIndex: 0,
			tracks: [
				UNHURRIED,
			],
		});
		await client.command(token, {
			command: 'play',
		});

		const playing = await until((state) => state.playback.positionMs > 0, 'the position to move');

		let answered = false;
		const polling = client.state(token, playing.version);

		polling.then(
			() => {
				answered = true;
			},
			() => {},
		);

		// Progress ticks five times a second, so an unfiltered version bump would answer at once.
		await new Promise((resolve) => setTimeout(resolve, 2_000));

		expect(answered).toBe(false);

		polling.cancel?.();
	});
});

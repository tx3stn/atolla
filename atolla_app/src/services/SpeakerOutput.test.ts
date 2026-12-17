import { describe, expect, it } from 'bun:test';
import Strings from 'atolla_app/src/Strings';
import type { Album } from 'atolla_core/src/models/Album';
import type { Track } from 'atolla_core/src/models/Track';
import { InMemoryKeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import { LoopModes, PlaybackStore, PlayheadMoves } from 'atolla_player/src/stores/Playback';
import type {
	CacheWindowHeld,
	Command,
	CommandAccepted,
	Hello,
	Problem,
	StreamKeyAnswer,
} from 'atolla_sync/src/api/generated';
import type { PlayerAnswer } from 'atolla_sync/src/api/PlayerClient';
import type { PendingRequest } from 'atolla_sync/src/api/Transport';
import { PLAYERS_KEY, PlayersStore } from '../stores/Players';
import { SpeakerOutput } from './SpeakerOutput';
import { type ToastModel, ToastTypes } from './ToastService';

const album = {
	artistId: 'artist-1',
	artistName: 'Artist',
	id: 'album-1',
	name: 'Album',
} satisfies Album;
const track1 = {
	duration: 180,
	id: 'track-1',
	name: 'One',
} satisfies Track;
const track2 = {
	duration: 240,
	id: 'track-2',
	name: 'Two',
} satisfies Track;
const track3 = {
	duration: 300,
	id: 'track-3',
	name: 'Three',
} satisfies Track;
const track4 = {
	duration: 200,
	id: 'track-4',
	name: 'Four',
} satisfies Track;

const KITCHEN = {
	baseUrl: 'http://192.168.1.42:45889',
	enabled: false,
	icon: null,
	id: 'kitchen',
	name: 'Kitchen',
	token: 'k'.repeat(64),
};

const LOUNGE = {
	baseUrl: 'http://192.168.1.43:45889',
	enabled: false,
	icon: null,
	id: 'lounge',
	name: 'Lounge',
	token: 'l'.repeat(64),
};

const BEDROOM = {
	baseUrl: 'http://192.168.1.44:45889',
	enabled: false,
	icon: null,
	id: 'den',
	name: 'Den',
	token: 'd'.repeat(64),
};

const AUDIO_PORT = 45891;

const STREAM_KEYS: Record<string, string> = {
	[BEDROOM.baseUrl]: 'c'.repeat(64),
	[KITCHEN.baseUrl]: 'a'.repeat(64),
	[LOUNGE.baseUrl]: 'b'.repeat(64),
};

interface Sent {
	baseUrl: string;
	body: Command;
	token: string;
}

interface SentWindow {
	baseUrl: string;
	token: string;
	trackIds: Array<string>;
}

interface Target {
	host: string;
	port: number;
	token: string;
}

interface UploadWindow {
	sendFiles: boolean;
	trackIds: Array<string>;
}

const TRACK_CACHE_MAX_TRACKS = 20;

const RESTARTED_KITCHEN_KEY = 'e'.repeat(64);

const TABLET = 'lounge tablet';

interface Options {
	keyRequestFails?: boolean;
	keys?: Record<string, string>;
	keysHeld?: Promise<void>;
	notPaired?: Array<typeof KITCHEN>;
	offline?: boolean;
	refusing?: boolean;
	silent?: boolean;
	speakers?: Array<typeof KITCHEN>;
	staleClock?: 'command' | 'media' | 'streamKey';
	streamKeyRefused?: boolean;
	streamsAudio?: boolean;
	userId?: string;
}

function answer(refusing: boolean): PendingRequest<PlayerAnswer<CommandAccepted | Problem>> {
	const settled = refusing
		? Promise.reject(new Error('unreachable'))
		: Promise.resolve({
				headers: {},
				json: {} as CommandAccepted,
				status: 202,
			});
	return Object.assign(settled, {
		cancel: () => {},
	});
}

function heldNothing(): PendingRequest<PlayerAnswer<CacheWindowHeld | Problem>> {
	return Object.assign(
		Promise.resolve({
			headers: {},
			json: {
				held: [],
			},
			status: 200,
		}),
		{
			cancel: () => {},
		},
	);
}

function greeting(options: Options): PendingRequest<PlayerAnswer<Hello | Problem>> {
	if (options.silent === true) {
		return Object.assign(Promise.reject(new Error('unreachable')), {
			cancel: () => {},
		});
	}

	const streamsAudio = options.streamsAudio ?? true;
	const hello: Hello = {
		apiVersions: [
			1,
		],
		...(streamsAudio
			? {
					audioPort: AUDIO_PORT,
				}
			: {}),
		id: 'c2be50c9b97e1c53',
		name: 'Speaker',
		tier: 'tight',
		v: 1,
		version: '0.0.0',
	};
	return Object.assign(
		Promise.resolve({
			headers: {},
			json: hello,
			status: 200,
		}),
		{
			cancel: () => {},
		},
	);
}

function keyAnswer(
	baseUrl: string,
	options: Options,
): PendingRequest<PlayerAnswer<StreamKeyAnswer | Problem>> {
	if (options.keyRequestFails === true) {
		return Object.assign(Promise.reject(new Error('unreachable')), {
			cancel: () => {},
		});
	}

	const key = options.keys?.[baseUrl] ?? STREAM_KEYS[baseUrl];
	const answered = (options.keysHeld ?? Promise.resolve()).then(() => ({
		headers: {},
		json: {
			key,
		},
		status: 200,
	}));

	return Object.assign(answered, {
		cancel: () => {},
	});
}

function isNotPaired(options: Options, baseUrl: string): boolean {
	return options.notPaired?.some((speaker) => speaker.baseUrl === baseUrl) === true;
}

function clockRefused<T>(): PendingRequest<PlayerAnswer<T | Problem>> {
	const problem: Problem = {
		code: 'stale_request',
		status: 401,
		title: 'Stale request',
	};
	return Object.assign(
		Promise.resolve({
			headers: {},
			json: problem,
			status: 401,
		}),
		{
			cancel: () => {},
		},
	);
}

function playerTaken<T>(): PendingRequest<PlayerAnswer<T | Problem>> {
	const problem: Problem = {
		code: 'player_taken',
		controllerName: TABLET,
		status: 409,
		title: 'Player taken',
	};
	return Object.assign(
		Promise.resolve({
			headers: {},
			json: problem,
			status: 409,
		}),
		{
			cancel: () => {},
		},
	);
}

function tokenRefused<T>(): PendingRequest<PlayerAnswer<T | Problem>> {
	const problem: Problem = {
		code: 'invalid_token',
		status: 401,
		title: 'Invalid token',
	};
	return Object.assign(
		Promise.resolve({
			headers: {},
			json: problem,
			status: 401,
		}),
		{
			cancel: () => {},
		},
	);
}

async function harness(options: Options = {}) {
	const keyValueStore = new InMemoryKeyValueStore();
	await keyValueStore.storeString(
		PLAYERS_KEY,
		JSON.stringify({
			players: options.speakers ?? [
				KITCHEN,
			],
			thisDeviceEnabled: false,
			version: 1,
		}),
	);
	const playersStore = new PlayersStore({
		store: keyValueStore,
	});
	const playbackStore = new PlaybackStore();
	const sent: Array<Sent> = [];
	const sentWindows: Array<SentWindow> = [];
	const keyRequests: Array<{
		baseUrl: string;
		token: string;
	}> = [];
	const mode = {
		offline: options.offline === true,
	};
	const targets: Array<Target> = [];
	const taken = new Set<string>();
	const toasts: Array<ToastModel> = [];
	const uploadWindows: Array<UploadWindow> = [];
	const waited: Array<number> = [];
	const waiting: Array<() => void> = [];
	const output = new SpeakerOutput({
		createClient: (baseUrl) => ({
			command: (token, body) => {
				sent.push({
					baseUrl,
					body,
					token,
				});
				if (taken.has(baseUrl)) {
					return playerTaken();
				}
				if (options.staleClock === 'command') {
					return clockRefused();
				}
				return isNotPaired(options, baseUrl) ? tokenRefused() : answer(options.refusing === true);
			},
			hello: () => greeting(options),
			media: (token, body) => {
				sentWindows.push({
					baseUrl,
					token,
					trackIds: body.trackIds,
				});
				if (options.staleClock === 'media') {
					return clockRefused();
				}
				return isNotPaired(options, baseUrl) ? tokenRefused() : heldNothing();
			},
			streamKey: (token) => {
				keyRequests.push({
					baseUrl,
					token,
				});
				if (taken.has(baseUrl)) {
					return playerTaken();
				}
				if (options.staleClock === 'streamKey') {
					return clockRefused();
				}
				return isNotPaired(options, baseUrl) || options.streamKeyRefused === true
					? tokenRefused()
					: keyAnswer(baseUrl, options);
			},
		}),
		isOffline: () => mode.offline,
		playbackStore,
		playersStore,
		showToast: (model) => {
			toasts.push(model);
		},
		trackCacheMaxTracks: () => TRACK_CACHE_MAX_TRACKS,
		uploader: {
			setTarget: (host, port, token) => {
				targets.push({
					host,
					port,
					token,
				});
			},
			setWindow: (trackIds, sendFiles) => {
				uploadWindows.push({
					sendFiles,
					trackIds,
				});
			},
		},
		userId: () => options.userId ?? 'user-1',
		wait: (ms) => {
			waited.push(ms);
			return new Promise<void>((resolve) => {
				waiting.push(resolve);
			});
		},
	});
	let unassigned: (id: string) => void = () => {};
	playersStore.onUnassigned = (listener) => {
		unassigned = listener;
		return () => {};
	};
	let takenOver: (id: string, controllerName: string) => void = () => {};
	playersStore.onTaken = (listener) => {
		takenOver = listener;
		return () => {};
	};
	output.start();
	await settle();

	const commands = (): Array<Command> => sent.map((entry) => entry.body);
	const commandsTo = (speaker: typeof KITCHEN): Array<Command> =>
		sent.filter((entry) => entry.baseUrl === speaker.baseUrl).map((entry) => entry.body);
	const clear = (): void => {
		sent.length = 0;
		sentWindows.length = 0;
		targets.length = 0;
		uploadWindows.length = 0;
	};
	const elapse = async (): Promise<void> => {
		for (const resolve of waiting.splice(0)) {
			resolve();
		}
		await settle();
	};

	return {
		clear,
		commands,
		commandsTo,
		elapse,
		keyRequests,
		mode,
		output,
		playbackStore,
		playersStore,
		reportTakenOver: (speaker: typeof KITCHEN) => takenOver(speaker.id, TABLET),
		restarted: (speaker: typeof KITCHEN) => unassigned(speaker.id),
		sent,
		sentWindows,
		takeOver: (speaker: typeof KITCHEN) => {
			taken.add(speaker.baseUrl);
		},
		targets,
		toasts,
		uploadWindows,
		waited,
	};
}

async function grouped(speakers: Array<typeof KITCHEN>) {
	const setup = await harness({
		speakers,
	});
	setup.playbackStore.play(
		[
			track1,
			track2,
			track3,
		],
		album,
		0,
	);
	for (const speaker of speakers) {
		setup.playersStore.setEnabled(speaker.id, true);
	}
	await settle();
	setup.clear();
	return setup;
}

async function playingThroughKitchen(options: Options = {}) {
	const setup = await harness(options);
	setup.playbackStore.play(
		[
			track1,
			track2,
			track3,
		],
		album,
		0,
	);
	setup.playersStore.setEnabled(KITCHEN.id, true);
	await settle();
	setup.clear();
	return setup;
}

function settle(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

describe('SpeakerOutput', () => {
	it('sends a speaker the current and next track when it is switched on', async () => {
		const { commands, playbackStore, playersStore, sent } = await harness();
		playbackStore.play(
			[
				track1,
				track2,
				track3,
			],
			album,
			0,
		);
		playbackStore.updateProgress(30);

		playersStore.setEnabled(KITCHEN.id, true);
		await settle();

		expect(commands()).toEqual([
			{
				album,
				command: 'setQueue',
				trackIndex: 0,
				tracks: [
					track1,
					track2,
				],
				userId: 'user-1',
			},
			{
				command: 'setLoopMode',
				loopMode: LoopModes.none,
			},
			{
				command: 'seek',
				positionMs: 30000,
			},
		]);
		expect(sent.every((entry) => entry.token === KITCHEN.token)).toBe(true);
		expect(sent.every((entry) => entry.baseUrl === KITCHEN.baseUrl)).toBe(true);
	});

	it('pauses a speaker it switches on while the phone is paused', async () => {
		const { commands, playbackStore, playersStore } = await harness();
		playbackStore.play(
			[
				track1,
				track2,
			],
			album,
			0,
		);
		playbackStore.setPlaying(false);

		playersStore.setEnabled(KITCHEN.id, true);
		await settle();

		expect(commands()).toEqual([
			{
				album,
				command: 'setQueue',
				trackIndex: 0,
				tracks: [
					track1,
					track2,
				],
				userId: 'user-1',
			},
			{
				command: 'setLoopMode',
				loopMode: LoopModes.none,
			},
			{
				command: 'pause',
			},
		]);
	});

	it('leaves the queue unowned when nobody is signed in', async () => {
		const { commands, playbackStore, playersStore } = await harness({
			userId: '',
		});
		playbackStore.play(
			[
				track1,
			],
			album,
			0,
		);

		playersStore.setEnabled(KITCHEN.id, true);
		await settle();

		expect(commands()[0]).toEqual({
			album,
			command: 'setQueue',
			trackIndex: 0,
			tracks: [
				track1,
			],
		});
	});

	it('pauses a speaker once it is switched off and sends it nothing more', async () => {
		const { commands, playbackStore, playersStore } = await playingThroughKitchen();

		playersStore.setEnabled(KITCHEN.id, false);
		playbackStore.next();
		await settle();

		expect(commands()).toEqual([
			{
				command: 'pause',
			},
		]);
	});

	it('mirrors pause and resume', async () => {
		const { commands, playbackStore } = await playingThroughKitchen();

		playbackStore.playPause();
		playbackStore.playPause();
		await settle();

		expect(commands()).toEqual([
			{
				command: 'pause',
			},
			{
				command: 'play',
			},
		]);
	});

	it('mirrors a seek without sending the queue again', async () => {
		const { commands, playbackStore } = await playingThroughKitchen();

		playbackStore.seekTo(95.5);
		await settle();

		expect(commands()).toEqual([
			{
				command: 'seek',
				positionMs: 95500,
			},
		]);
	});

	it('only sends the following track when a track finishes, since the speaker moves on by itself', async () => {
		const { commands, playbackStore } = await playingThroughKitchen();

		playbackStore.reconcileToNativeTrack(track2.id, 0.3, PlayheadMoves.finished);
		await settle();

		expect(commands()).toEqual([
			{
				command: 'addToQueue',
				tracks: [
					track3,
				],
				userId: 'user-1',
			},
		]);
	});

	it('sends the queue again when the phone steps past a track that failed', async () => {
		const { commands, playbackStore } = await playingThroughKitchen();

		playbackStore.advancePastTrackId(track1.id, PlayheadMoves.jumped);
		await settle();

		expect(commands()).toEqual([
			{
				album,
				command: 'setQueue',
				trackIndex: 0,
				tracks: [
					track2,
					track3,
				],
				userId: 'user-1',
			},
		]);
	});

	it('sends the queue again when the user skips', async () => {
		const { commands, playbackStore } = await playingThroughKitchen();

		playbackStore.next();
		await settle();

		expect(commands()).toEqual([
			{
				album,
				command: 'setQueue',
				trackIndex: 0,
				tracks: [
					track2,
					track3,
				],
				userId: 'user-1',
			},
		]);
	});

	it('swaps the next track when the queue after the current one changes', async () => {
		const { commands, playbackStore } = await playingThroughKitchen();

		playbackStore.playNext([
			track4,
		]);
		await settle();

		expect(commands()).toEqual([
			{
				command: 'removeAt',
				trackId: track2.id,
				trackIndex: 1,
			},
			{
				command: 'addToQueue',
				tracks: [
					track4,
				],
				userId: 'user-1',
			},
		]);
	});

	it('finds the next track further along the speaker queue after a track finishes', async () => {
		const { clear, commands, playbackStore } = await playingThroughKitchen();
		playbackStore.reconcileToNativeTrack(track2.id, 0.3, PlayheadMoves.finished);
		await settle();
		clear();

		playbackStore.playNext([
			track4,
		]);
		await settle();

		expect(commands()).toEqual([
			{
				command: 'removeAt',
				trackId: track3.id,
				trackIndex: 2,
			},
			{
				command: 'addToQueue',
				tracks: [
					track4,
				],
				userId: 'user-1',
			},
		]);
	});

	it('mirrors the loop mode', async () => {
		const { commands, playbackStore } = await playingThroughKitchen();

		playbackStore.setLoopMode(LoopModes.track);
		await settle();

		expect(commands()).toEqual([
			{
				command: 'setLoopMode',
				loopMode: LoopModes.track,
			},
		]);
	});

	it('sends nothing when a repeated track comes round again', async () => {
		const { clear, commands, playbackStore } = await playingThroughKitchen();
		playbackStore.setLoopMode(LoopModes.track);
		await settle();
		clear();

		playbackStore.advancePastTrackId(track1.id, PlayheadMoves.finished);
		await settle();

		expect(commands()).toEqual([]);
	});

	it('sends the first track ahead at the end of a looping queue', async () => {
		const { clear, commands, playbackStore } = await playingThroughKitchen();
		playbackStore.jumpToIndex(2);
		playbackStore.setLoopMode(LoopModes.queue);
		await settle();
		clear();

		playbackStore.reconcileToNativeTrack(track1.id, 0.3, PlayheadMoves.finished);
		await settle();

		expect(commands()).toEqual([
			{
				command: 'addToQueue',
				tracks: [
					track2,
				],
				userId: 'user-1',
			},
		]);
	});

	it('leaves the speaker to finish the queue by itself', async () => {
		const { clear, commands, playbackStore } = await playingThroughKitchen();
		playbackStore.jumpToIndex(2);
		await settle();
		clear();

		playbackStore.advancePastTrackId(track3.id, PlayheadMoves.finished);
		await settle();

		expect(commands()).toEqual([]);
	});

	it('still pauses when the user pauses on the last track', async () => {
		const { clear, commands, playbackStore } = await playingThroughKitchen();
		playbackStore.jumpToIndex(2);
		playbackStore.updateProgress(30);
		await settle();
		clear();

		playbackStore.playPause();
		await settle();

		expect(commands()).toEqual([
			{
				command: 'pause',
			},
		]);
	});

	it('keeps sending after a command fails', async () => {
		const { commands, playbackStore } = await playingThroughKitchen({
			refusing: true,
		});

		playbackStore.playPause();
		playbackStore.playPause();
		await settle();

		expect(commands()).toEqual([
			{
				command: 'pause',
			},
			{
				command: 'play',
			},
		]);
	});

	it('stops listening once disposed', async () => {
		const { commands, output, playbackStore } = await playingThroughKitchen();

		output.dispose();
		playbackStore.playPause();
		await settle();

		expect(commands()).toEqual([]);
	});

	describe('a group of speakers', () => {
		it('drives the first speaker in the tab and has the others join it with its stream key', async () => {
			const { commandsTo, keyRequests, playbackStore, playersStore } = await harness({
				speakers: [
					KITCHEN,
					LOUNGE,
				],
			});
			playbackStore.play(
				[
					track1,
					track2,
				],
				album,
				0,
			);

			playersStore.setEnabled(KITCHEN.id, true);
			playersStore.setEnabled(LOUNGE.id, true);
			await settle();

			expect(commandsTo(KITCHEN)).toEqual([
				{
					album,
					command: 'setQueue',
					trackIndex: 0,
					tracks: [
						track1,
						track2,
					],
					userId: 'user-1',
				},
				{
					command: 'setLoopMode',
					loopMode: LoopModes.none,
				},
			]);
			expect(keyRequests).toEqual([
				{
					baseUrl: KITCHEN.baseUrl,
					token: KITCHEN.token,
				},
			]);
			expect(commandsTo(LOUNGE)).toEqual([
				{
					command: 'joinSource',
					host: '192.168.1.42',
					key: STREAM_KEYS[KITCHEN.baseUrl],
					port: AUDIO_PORT,
				},
			]);
		});

		it('sends playback changes to the source alone', async () => {
			const { commandsTo, playbackStore } = await grouped([
				KITCHEN,
				LOUNGE,
			]);

			playbackStore.playPause();
			playbackStore.seekTo(95.5);
			await settle();

			expect(commandsTo(KITCHEN)).toEqual([
				{
					command: 'pause',
				},
				{
					command: 'seek',
					positionMs: 95500,
				},
			]);
			expect(commandsTo(LOUNGE)).toEqual([]);
		});

		it('lets a member leave its source when it is switched off', async () => {
			const { commandsTo, playersStore } = await grouped([
				KITCHEN,
				LOUNGE,
			]);

			playersStore.setEnabled(LOUNGE.id, false);
			await settle();

			expect(commandsTo(LOUNGE)).toEqual([
				{
					command: 'joinSource',
				},
			]);
			expect(commandsTo(KITCHEN)).toEqual([]);
		});

		it('hands the group to the next speaker when the source is switched off', async () => {
			const { commandsTo, playersStore } = await grouped([
				KITCHEN,
				LOUNGE,
				BEDROOM,
			]);

			playersStore.setEnabled(KITCHEN.id, false);
			await settle();

			expect(commandsTo(KITCHEN)).toEqual([
				{
					command: 'pause',
				},
			]);
			expect(commandsTo(LOUNGE)).toEqual([
				{
					command: 'joinSource',
				},
				{
					album,
					command: 'setQueue',
					trackIndex: 0,
					tracks: [
						track1,
						track2,
					],
					userId: 'user-1',
				},
				{
					command: 'setLoopMode',
					loopMode: LoopModes.none,
				},
			]);
			expect(commandsTo(BEDROOM)).toEqual([
				{
					command: 'joinSource',
					host: '192.168.1.43',
					key: STREAM_KEYS[LOUNGE.baseUrl],
					port: AUDIO_PORT,
				},
			]);
		});

		it('swaps the source when another speaker is moved to the top of the tab', async () => {
			const { commandsTo, playersStore } = await grouped([
				KITCHEN,
				LOUNGE,
			]);

			playersStore.reorder(2, 1);
			await settle();

			expect(commandsTo(KITCHEN)).toEqual([
				{
					command: 'pause',
				},
				{
					command: 'joinSource',
					host: '192.168.1.43',
					key: STREAM_KEYS[LOUNGE.baseUrl],
					port: AUDIO_PORT,
				},
			]);
			expect(commandsTo(LOUNGE)).toEqual([
				{
					command: 'joinSource',
				},
				{
					album,
					command: 'setQueue',
					trackIndex: 0,
					tracks: [
						track1,
						track2,
					],
					userId: 'user-1',
				},
				{
					command: 'setLoopMode',
					loopMode: LoopModes.none,
				},
			]);
		});

		it('leaves the others unjoined when the source streams no audio', async () => {
			const { commandsTo, playbackStore, playersStore } = await harness({
				speakers: [
					KITCHEN,
					LOUNGE,
				],
				streamsAudio: false,
			});
			playbackStore.play(
				[
					track1,
					track2,
				],
				album,
				0,
			);

			playersStore.setEnabled(KITCHEN.id, true);
			playersStore.setEnabled(LOUNGE.id, true);
			await settle();

			expect(commandsTo(LOUNGE)).toEqual([]);
		});

		it('sends a member switched back on the key its source has now', async () => {
			const options: Options = {
				speakers: [
					KITCHEN,
					LOUNGE,
				],
			};
			const { clear, commandsTo, playbackStore, playersStore } = await harness(options);
			playbackStore.play(
				[
					track1,
					track2,
				],
				album,
				0,
			);
			playersStore.setEnabled(KITCHEN.id, true);
			playersStore.setEnabled(LOUNGE.id, true);
			await settle();
			clear();

			options.keys = {
				[KITCHEN.baseUrl]: RESTARTED_KITCHEN_KEY,
			};
			playersStore.setEnabled(LOUNGE.id, false);
			playersStore.setEnabled(LOUNGE.id, true);
			await settle();

			expect(commandsTo(LOUNGE)).toEqual([
				{
					command: 'joinSource',
				},
				{
					command: 'joinSource',
					host: '192.168.1.42',
					key: RESTARTED_KITCHEN_KEY,
					port: AUDIO_PORT,
				},
			]);
		});

		it('joins a member switched back on to a source that did not answer before', async () => {
			const options: Options = {
				silent: true,
				speakers: [
					KITCHEN,
					LOUNGE,
				],
			};
			const { commandsTo, playbackStore, playersStore } = await harness(options);
			playbackStore.play(
				[
					track1,
					track2,
				],
				album,
				0,
			);
			playersStore.setEnabled(KITCHEN.id, true);
			playersStore.setEnabled(LOUNGE.id, true);
			await settle();

			options.silent = false;
			playersStore.setEnabled(LOUNGE.id, false);
			playersStore.setEnabled(LOUNGE.id, true);
			await settle();

			const lounge = commandsTo(LOUNGE);
			expect(lounge[lounge.length - 1]).toEqual({
				command: 'joinSource',
				host: '192.168.1.42',
				key: STREAM_KEYS[KITCHEN.baseUrl],
				port: AUDIO_PORT,
			});
		});

		it('sends a member nothing for a source that stopped being the source while its key was on the way', async () => {
			let releaseKeys = (): void => {};
			const options: Options = {
				keysHeld: new Promise((resolve) => {
					releaseKeys = resolve;
				}),
				speakers: [
					KITCHEN,
					LOUNGE,
				],
			};
			const { commandsTo, playbackStore, playersStore } = await harness(options);
			playbackStore.play(
				[
					track1,
					track2,
				],
				album,
				0,
			);
			playersStore.setEnabled(KITCHEN.id, true);
			playersStore.setEnabled(LOUNGE.id, true);
			await settle();

			playersStore.reorder(2, 1);
			releaseKeys();
			await settle();

			expect(commandsTo(LOUNGE)).not.toContainEqual({
				command: 'joinSource',
				host: '192.168.1.42',
				key: STREAM_KEYS[KITCHEN.baseUrl],
				port: AUDIO_PORT,
			});
			const kitchen = commandsTo(KITCHEN);
			expect(kitchen[kitchen.length - 1]).toEqual({
				command: 'joinSource',
				host: '192.168.1.43',
				key: STREAM_KEYS[LOUNGE.baseUrl],
				port: AUDIO_PORT,
			});
		});

		it('leaves the others unjoined when the source does not give its stream key', async () => {
			const { commandsTo, playbackStore, playersStore } = await harness({
				keyRequestFails: true,
				speakers: [
					KITCHEN,
					LOUNGE,
				],
			});
			playbackStore.play(
				[
					track1,
					track2,
				],
				album,
				0,
			);

			playersStore.setEnabled(KITCHEN.id, true);
			playersStore.setEnabled(LOUNGE.id, true);
			await settle();

			expect(commandsTo(LOUNGE)).toEqual([]);
		});

		it('leaves the others unjoined when the source does not answer its greeting', async () => {
			const { commandsTo, playbackStore, playersStore } = await harness({
				silent: true,
				speakers: [
					KITCHEN,
					LOUNGE,
				],
			});
			playbackStore.play(
				[
					track1,
					track2,
				],
				album,
				0,
			);

			playersStore.setEnabled(KITCHEN.id, true);
			playersStore.setEnabled(LOUNGE.id, true);
			await settle();

			expect(commandsTo(LOUNGE)).toEqual([]);
		});

		it('tries joining again 5s after the source did not answer its greeting', async () => {
			const options: Options = {
				silent: true,
				speakers: [
					KITCHEN,
					LOUNGE,
				],
			};
			const { commandsTo, elapse, playbackStore, playersStore, waited } = await harness(options);
			playbackStore.play(
				[
					track1,
					track2,
				],
				album,
				0,
			);
			playersStore.setEnabled(KITCHEN.id, true);
			playersStore.setEnabled(LOUNGE.id, true);
			await settle();

			expect(commandsTo(LOUNGE)).toEqual([]);
			expect(waited).toEqual([
				5000,
			]);

			options.silent = false;
			await elapse();

			expect(commandsTo(LOUNGE)).toEqual([
				{
					command: 'joinSource',
					host: '192.168.1.42',
					key: STREAM_KEYS[KITCHEN.baseUrl],
					port: AUDIO_PORT,
				},
			]);
		});

		it('tries joining again 5s after the source did not give its stream key', async () => {
			const options: Options = {
				keyRequestFails: true,
				speakers: [
					KITCHEN,
					LOUNGE,
				],
			};
			const { commandsTo, elapse, playbackStore, playersStore, waited } = await harness(options);
			playbackStore.play(
				[
					track1,
					track2,
				],
				album,
				0,
			);
			playersStore.setEnabled(KITCHEN.id, true);
			playersStore.setEnabled(LOUNGE.id, true);
			await settle();

			expect(commandsTo(LOUNGE)).toEqual([]);
			expect(waited).toEqual([
				5000,
			]);

			options.keyRequestFails = false;
			await elapse();

			expect(commandsTo(LOUNGE)).toEqual([
				{
					command: 'joinSource',
					host: '192.168.1.42',
					key: STREAM_KEYS[KITCHEN.baseUrl],
					port: AUDIO_PORT,
				},
			]);
		});

		it('does not try joining again once the member is switched off', async () => {
			const options: Options = {
				silent: true,
				speakers: [
					KITCHEN,
					LOUNGE,
				],
			};
			const { commandsTo, elapse, playbackStore, playersStore } = await harness(options);
			playbackStore.play(
				[
					track1,
					track2,
				],
				album,
				0,
			);
			playersStore.setEnabled(KITCHEN.id, true);
			playersStore.setEnabled(LOUNGE.id, true);
			await settle();

			playersStore.setEnabled(LOUNGE.id, false);
			options.silent = false;
			await elapse();

			expect(commandsTo(LOUNGE)).toEqual([
				{
					command: 'joinSource',
				},
			]);
		});

		it('does not try joining again a source that streams no audio', async () => {
			const { playbackStore, playersStore, waited } = await harness({
				speakers: [
					KITCHEN,
					LOUNGE,
				],
				streamsAudio: false,
			});
			playbackStore.play(
				[
					track1,
					track2,
				],
				album,
				0,
			);
			playersStore.setEnabled(KITCHEN.id, true);
			playersStore.setEnabled(LOUNGE.id, true);
			await settle();

			expect(waited).toEqual([]);
		});
	});

	describe('uploads to the source', () => {
		it('points the uploader at the speaker it drives and sends it the window, without files online', async () => {
			const { playbackStore, playersStore, targets, uploadWindows } = await harness();
			playbackStore.play(
				[
					track1,
					track2,
					track3,
				],
				album,
				1,
			);

			playersStore.setEnabled(KITCHEN.id, true);
			await settle();

			expect(targets).toEqual([
				{
					host: '192.168.1.42',
					port: 45889,
					token: KITCHEN.token,
				},
			]);
			expect(uploadWindows).toEqual([
				{
					sendFiles: false,
					trackIds: [
						track1.id,
						track2.id,
						track3.id,
					],
				},
			]);
		});

		it('sends files and no account in offline mode', async () => {
			const { commands, playbackStore, playersStore, uploadWindows } = await harness({
				offline: true,
			});
			playbackStore.play(
				[
					track1,
					track2,
				],
				album,
				0,
			);

			playersStore.setEnabled(KITCHEN.id, true);
			await settle();

			expect(uploadWindows).toEqual([
				{
					sendFiles: true,
					trackIds: [
						track1.id,
						track2.id,
					],
				},
			]);
			expect(commands()[0]).toEqual({
				album,
				command: 'setQueue',
				trackIndex: 0,
				tracks: [
					track1,
					track2,
				],
			});
		});

		it('sends the window again when the queue changes', async () => {
			const { playbackStore, uploadWindows } = await playingThroughKitchen();

			playbackStore.play(
				[
					track3,
					track4,
				],
				album,
				0,
			);
			await settle();

			expect(uploadWindows).toEqual([
				{
					sendFiles: false,
					trackIds: [
						track3.id,
						track4.id,
					],
				},
			]);
		});

		it('leaves the window alone when only the playhead moves', async () => {
			const { playbackStore, uploadWindows } = await playingThroughKitchen();

			playbackStore.playPause();
			playbackStore.seekTo(95.5);
			await settle();

			expect(uploadWindows).toEqual([]);
		});

		it('sends the same window with files once the phone goes offline, and nothing to the speaker', async () => {
			const { commands, mode, output, uploadWindows } = await playingThroughKitchen();

			mode.offline = true;
			output.connectionModeChanged();
			await settle();

			expect(uploadWindows).toEqual([
				{
					sendFiles: true,
					trackIds: [
						track1.id,
						track2.id,
						track3.id,
					],
				},
			]);
			expect(commands()).toEqual([]);
		});

		it('sends the uploader nothing while no speaker is on', async () => {
			const { mode, output, playbackStore, targets, uploadWindows } = await harness();
			playbackStore.play(
				[
					track1,
					track2,
				],
				album,
				0,
			);

			mode.offline = true;
			output.connectionModeChanged();
			await settle();

			expect(targets).toEqual([]);
			expect(uploadWindows).toEqual([]);
		});

		it('empties the window of a speaker that stops being the source and uploads to the new one', async () => {
			const { playersStore, sentWindows, targets } = await grouped([
				KITCHEN,
				LOUNGE,
			]);

			playersStore.setEnabled(KITCHEN.id, false);
			await settle();

			expect(sentWindows).toEqual([
				{
					baseUrl: KITCHEN.baseUrl,
					token: KITCHEN.token,
					trackIds: [],
				},
			]);
			expect(targets).toEqual([
				{
					host: '192.168.1.43',
					port: 45889,
					token: LOUNGE.token,
				},
			]);
		});

		it('empties the window of the last speaker switched off and stops the uploader', async () => {
			const { playersStore, sentWindows, targets } = await playingThroughKitchen();

			playersStore.setEnabled(KITCHEN.id, false);
			await settle();

			expect(sentWindows).toEqual([
				{
					baseUrl: KITCHEN.baseUrl,
					token: KITCHEN.token,
					trackIds: [],
				},
			]);
			expect(targets).toEqual([
				{
					host: '',
					port: 0,
					token: '',
				},
			]);
		});
	});

	describe('a speaker that restarted', () => {
		it('sends a restarted source its queue and window again, and rejoins its members with its new key', async () => {
			const options: Options = {
				speakers: [
					KITCHEN,
					LOUNGE,
				],
			};
			const setup = await harness(options);
			setup.playbackStore.play(
				[
					track1,
					track2,
				],
				album,
				0,
			);
			setup.playersStore.setEnabled(KITCHEN.id, true);
			setup.playersStore.setEnabled(LOUNGE.id, true);
			await settle();
			const window = setup.uploadWindows[setup.uploadWindows.length - 1];
			setup.clear();

			options.keys = {
				[KITCHEN.baseUrl]: RESTARTED_KITCHEN_KEY,
			};
			setup.restarted(KITCHEN);
			await settle();

			expect(setup.commandsTo(KITCHEN)).toEqual([
				{
					album,
					command: 'setQueue',
					trackIndex: 0,
					tracks: [
						track1,
						track2,
					],
					userId: 'user-1',
				},
				{
					command: 'setLoopMode',
					loopMode: LoopModes.none,
				},
			]);
			expect(setup.commandsTo(LOUNGE)).toEqual([
				{
					command: 'joinSource',
					host: '192.168.1.42',
					key: RESTARTED_KITCHEN_KEY,
					port: AUDIO_PORT,
				},
			]);
			expect(setup.uploadWindows).toEqual([
				window,
			]);
			expect(setup.sentWindows).toEqual([]);
		});

		it('rejoins a restarted member, and sends its source nothing', async () => {
			const { commandsTo, restarted } = await grouped([
				KITCHEN,
				LOUNGE,
			]);

			restarted(LOUNGE);
			await settle();

			expect(commandsTo(LOUNGE)).toEqual([
				{
					command: 'joinSource',
					host: '192.168.1.42',
					key: STREAM_KEYS[KITCHEN.baseUrl],
					port: AUDIO_PORT,
				},
			]);
			expect(commandsTo(KITCHEN)).toEqual([]);
		});
	});

	describe('a speaker that is not paired with this phone', () => {
		it('marks it not paired and leads with the next speaker', async () => {
			const { commandsTo, playbackStore, playersStore } = await harness({
				notPaired: [
					KITCHEN,
				],
				speakers: [
					KITCHEN,
					LOUNGE,
				],
			});
			playbackStore.play(
				[
					track1,
					track2,
				],
				album,
				0,
			);

			playersStore.setEnabled(KITCHEN.id, true);
			playersStore.setEnabled(LOUNGE.id, true);
			await settle();

			expect(
				playersStore.enabledSpeakers().find((player) => player.id === KITCHEN.id)?.paired,
			).toBe(false);
			expect(commandsTo(LOUNGE)).toContainEqual({
				album,
				command: 'setQueue',
				trackIndex: 0,
				tracks: [
					track1,
					track2,
				],
				userId: 'user-1',
			});
		});

		it('does not ask a source that refused its stream key again', async () => {
			const { elapse, keyRequests, playbackStore, playersStore } = await harness({
				speakers: [
					KITCHEN,
					LOUNGE,
				],
				streamKeyRefused: true,
			});
			playbackStore.play(
				[
					track1,
					track2,
				],
				album,
				0,
			);
			playersStore.setEnabled(KITCHEN.id, true);
			playersStore.setEnabled(LOUNGE.id, true);
			await settle();

			await elapse();

			expect(
				playersStore.enabledSpeakers().find((player) => player.id === KITCHEN.id)?.paired,
			).toBe(false);
			expect(keyRequests).toHaveLength(1);
		});
	});

	describe('a speaker another controller takes over', () => {
		function enabledIds(playersStore: PlayersStore): Array<string> {
			return playersStore.enabledSpeakers().map((player) => player.id);
		}

		function toastFor(speaker: typeof KITCHEN): ToastModel {
			return {
				message: Strings.playersTakenOver(TABLET, speaker.name),
				variant: ToastTypes.info,
			};
		}

		it('switches a follower off, sends it nothing and plays on', async () => {
			const { commandsTo, playbackStore, playersStore, reportTakenOver, toasts } = await grouped([
				KITCHEN,
				LOUNGE,
			]);

			reportTakenOver(LOUNGE);
			await settle();

			expect(enabledIds(playersStore)).toEqual([
				KITCHEN.id,
			]);
			expect(commandsTo(LOUNGE)).toEqual([]);
			expect(playbackStore.isPlaying).toBe(true);
			expect(toasts).toEqual([
				toastFor(LOUNGE),
			]);
		});

		it('pauses when its source is taken, and sends the source nothing more', async () => {
			const { commandsTo, playbackStore, playersStore, reportTakenOver, sentWindows, toasts } =
				await grouped([
					KITCHEN,
					LOUNGE,
				]);

			reportTakenOver(KITCHEN);
			await settle();

			expect(enabledIds(playersStore)).toEqual([
				LOUNGE.id,
			]);
			expect(playbackStore.isPlaying).toBe(false);
			expect(commandsTo(KITCHEN)).toEqual([]);
			expect(sentWindows).toEqual([]);
			expect(toasts).toEqual([
				toastFor(KITCHEN),
			]);
		});

		it('hands the queue to the next speaker, paused, when its source is taken', async () => {
			const { commandsTo, reportTakenOver } = await grouped([
				KITCHEN,
				LOUNGE,
			]);

			reportTakenOver(KITCHEN);
			await settle();

			const lounge = commandsTo(LOUNGE);
			expect(lounge).toContainEqual({
				album,
				command: 'setQueue',
				trackIndex: 0,
				tracks: [
					track1,
					track2,
				],
				userId: 'user-1',
			});
			expect(lounge[lounge.length - 1]).toEqual({
				command: 'pause',
			});
		});

		it('stops uploading to a source another controller took over', async () => {
			const { reportTakenOver, targets } = await playingThroughKitchen();

			reportTakenOver(KITCHEN);
			await settle();

			expect(targets).toEqual([
				{
					host: '',
					port: 0,
					token: '',
				},
			]);
		});

		it('notices a takeover from a command the speaker refuses', async () => {
			const { playbackStore, playersStore, takeOver, toasts } = await playingThroughKitchen();
			takeOver(KITCHEN);

			playbackStore.setLoopMode(LoopModes.track);
			await settle();

			expect(enabledIds(playersStore)).toEqual([]);
			expect(playbackStore.isPlaying).toBe(false);
			expect(toasts).toEqual([
				toastFor(KITCHEN),
			]);
		});

		it('notices a takeover from a stream key the source refuses', async () => {
			const { keyRequests, playersStore, takeOver, toasts } = await playingThroughKitchen({
				speakers: [
					KITCHEN,
					LOUNGE,
				],
			});
			takeOver(KITCHEN);

			playersStore.setEnabled(LOUNGE.id, true);
			await settle();

			expect(keyRequests.map((request) => request.baseUrl)).toEqual([
				KITCHEN.baseUrl,
			]);
			expect(enabledIds(playersStore)).toEqual([
				LOUNGE.id,
			]);
			expect(toasts).toEqual([
				toastFor(KITCHEN),
			]);
		});

		it('says so once when it learns of the same takeover more than once', async () => {
			const { playbackStore, reportTakenOver, takeOver, toasts } = await playingThroughKitchen();
			takeOver(KITCHEN);

			playbackStore.setLoopMode(LoopModes.track);
			reportTakenOver(KITCHEN);
			await settle();

			expect(toasts).toEqual([
				toastFor(KITCHEN),
			]);
		});
	});

	describe("a speaker that refuses this phone's clock", () => {
		function isPaired(playersStore: PlayersStore, id: string): boolean | undefined {
			return playersStore
				.sections()
				.flatMap((section) => section.players)
				.find((player) => player.id === id)?.paired;
		}

		it('keeps it paired when it refuses a command', async () => {
			const { playersStore } = await playingThroughKitchen({
				staleClock: 'command',
			});

			expect(isPaired(playersStore, KITCHEN.id)).toBe(true);
		});

		it('keeps a source paired when it refuses an empty window', async () => {
			const { playersStore, sentWindows } = await playingThroughKitchen({
				staleClock: 'media',
			});

			playersStore.setEnabled(KITCHEN.id, false);
			await settle();

			expect(sentWindows.map((sentWindow) => sentWindow.baseUrl)).toEqual([
				KITCHEN.baseUrl,
			]);
			expect(isPaired(playersStore, KITCHEN.id)).toBe(true);
		});

		it('keeps a source paired, and asks it again, when it refuses the stream key', async () => {
			const { elapse, keyRequests, playbackStore, playersStore } = await harness({
				speakers: [
					KITCHEN,
					LOUNGE,
				],
				staleClock: 'streamKey',
			});
			playbackStore.play(
				[
					track1,
					track2,
				],
				album,
				0,
			);
			playersStore.setEnabled(KITCHEN.id, true);
			playersStore.setEnabled(LOUNGE.id, true);
			await settle();

			await elapse();

			expect(isPaired(playersStore, KITCHEN.id)).toBe(true);
			expect(keyRequests).toHaveLength(2);
		});
	});
});

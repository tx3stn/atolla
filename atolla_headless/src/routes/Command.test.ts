import { describe, expect, it } from 'bun:test';
import type { Album } from 'atolla_core/src/models/Album';
import type { Track } from 'atolla_core/src/models/Track';
import { InMemoryKeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import { LoopModes, PlaybackStore } from 'atolla_player/src/stores/Playback';
import type { SourceTarget } from '../audio/Stream';
import { type Assignment, makeAssignment } from '../state/Assignment';
import { makeQueueOwner } from '../state/QueueOwner';
import { makeStateVersion } from '../state/Version';
import { type CommandDeps, handleCommand } from './Command';

const ALBUM: Album = {
	artistId: 'a1',
	artistName: 'Aphex Twin',
	id: 'al1',
	name: 'Selected Ambient Works',
};

function track(id: string, name = `track ${id}`): Track {
	return {
		duration: 180,
		id,
		name,
	};
}

const TRACKS = [
	track('t1'),
	track('t2'),
	track('t3'),
];

const STREAM_KEY = '3e9d1f7a5c0b8246e1d3f5a7c9b0e2d4f6a8c1e3b5d7f9a0c2e4b6d8f1a3c5e7';

function fixture(): CommandDeps & {
	assignment: Assignment;
	joined: Array<SourceTarget | null>;
} {
	const playback = new PlaybackStore();
	const version = makeStateVersion();
	const joined: Array<SourceTarget | null> = [];

	playback.subscribe(() => version.bump());

	return {
		assignment: makeAssignment(version),
		joined,
		playback,
		queueOwner: makeQueueOwner(new InMemoryKeyValueStore()),
		restored: Promise.resolve(),
		stream: {
			join: (target) => joined.push(target),
		},
		version,
	};
}

async function send(deps: CommandDeps, command: Record<string, unknown>) {
	const answer = await handleCommand(deps, JSON.stringify(command));

	return {
		body: answer.body === '' ? undefined : JSON.parse(answer.body),
		status: answer.status,
	};
}

async function queued(deps: CommandDeps): Promise<void> {
	await send(deps, {
		album: ALBUM,
		command: 'setQueue',
		trackIndex: 0,
		tracks: TRACKS,
	});
}

describe('handleCommand', () => {
	it('accepts a command and answers with the version reflecting it', async () => {
		const deps = fixture();

		const answer = await send(deps, {
			command: 'play',
		});

		expect(answer.status).toBe(202);
		expect(answer.body).toEqual({
			version: deps.version.current,
		});
	});

	it('advances the version when the command changed something', async () => {
		const deps = fixture();
		const before = deps.version.current;

		await send(deps, {
			command: 'play',
		});

		expect(deps.version.current).toBeGreaterThan(before);
	});

	it('leaves the version alone when the command changed nothing', async () => {
		const deps = fixture();
		await send(deps, {
			command: 'pause',
		});
		const settled = deps.version.current;

		await send(deps, {
			command: 'pause',
		});

		expect(deps.version.current).toBe(settled);
	});

	it('starts and stops playback', async () => {
		const deps = fixture();

		await send(deps, {
			command: 'play',
		});
		expect(deps.playback.isPlaying).toBe(true);

		await send(deps, {
			command: 'pause',
		});
		expect(deps.playback.isPlaying).toBe(false);
	});

	it('replaces the queue, with the album it came from', async () => {
		const deps = fixture();

		await send(deps, {
			album: ALBUM,
			command: 'setQueue',
			trackIndex: 1,
			tracks: TRACKS,
		});

		expect(deps.playback.tracks.map((t) => t.id)).toEqual([
			't1',
			't2',
			't3',
		]);
		expect(deps.playback.trackIndex).toBe(1);
		expect(deps.playback.album).toEqual(ALBUM);
	});

	it('replaces the queue with no album when none was sent', async () => {
		const deps = fixture();

		await send(deps, {
			command: 'setQueue',
			tracks: TRACKS,
		});

		expect(deps.playback.tracks).toHaveLength(3);
		expect(deps.playback.album).toBeNull();
	});

	it('appends to the queue and inserts after the current track', async () => {
		const deps = fixture();
		await queued(deps);

		await send(deps, {
			command: 'addToQueue',
			tracks: [
				track('t9'),
			],
		});
		expect(deps.playback.tracks[deps.playback.tracks.length - 1]?.id).toBe('t9');

		await send(deps, {
			command: 'playNext',
			tracks: [
				track('t4'),
			],
		});
		expect(deps.playback.tracks[1]?.id).toBe('t4');
	});

	it('moves between tracks', async () => {
		const deps = fixture();
		await queued(deps);

		await send(deps, {
			command: 'next',
		});
		expect(deps.playback.trackIndex).toBe(1);

		await send(deps, {
			command: 'previous',
		});
		expect(deps.playback.trackIndex).toBe(0);
	});

	it('jumps to a position in the queue', async () => {
		const deps = fixture();
		await queued(deps);

		await send(deps, {
			command: 'jumpToIndex',
			trackIndex: 2,
		});

		expect(deps.playback.trackIndex).toBe(2);
	});

	it('removes and reorders queue entries', async () => {
		const deps = fixture();
		await queued(deps);

		await send(deps, {
			command: 'removeAt',
			trackIndex: 1,
		});
		expect(deps.playback.tracks.map((t) => t.id)).toEqual([
			't1',
			't3',
		]);

		await send(deps, {
			command: 'move',
			fromIndex: 0,
			toIndex: 1,
		});
		expect(deps.playback.tracks.map((t) => t.id)).toEqual([
			't3',
			't1',
		]);
	});

	it('seeks to a position given in milliseconds', async () => {
		const deps = fixture();
		await queued(deps);

		await send(deps, {
			command: 'seek',
			positionMs: 91234,
		});

		expect(deps.playback.progressSeconds).toBeCloseTo(91.234, 3);
	});

	it('sets the loop mode it was given rather than cycling', async () => {
		const deps = fixture();

		await send(deps, {
			command: 'setLoopMode',
			loopMode: 'track',
		});

		expect(deps.playback.loopMode).toBe(LoopModes.track);
	});

	it('joins the source it names with the key the source admits it by, or leaves it when it names none', async () => {
		const deps = fixture();

		await send(deps, {
			command: 'joinSource',
			host: '192.168.1.42',
			key: STREAM_KEY,
			port: 45891,
		});
		await send(deps, {
			command: 'joinSource',
		});

		expect(deps.joined).toEqual([
			{
				host: '192.168.1.42',
				key: STREAM_KEY,
				port: 45891,
			},
			null,
		]);
	});

	it('pauses its own queue when it joins a source', async () => {
		const deps = fixture();
		await queued(deps);
		await send(deps, {
			command: 'play',
		});

		await send(deps, {
			command: 'joinSource',
			host: '192.168.1.42',
			key: STREAM_KEY,
			port: 45891,
		});

		expect(deps.playback.isPlaying).toBe(false);
	});

	it('stops following its source when it is sent a queue, before the queue starts', async () => {
		const order: Array<string> = [];
		const deps = {
			...fixture(),
			stream: {
				join: (target: SourceTarget | null) => order.push(target === null ? 'left' : 'joined'),
			},
		};
		deps.playback.subscribe(() => order.push('queued'));

		await queued(deps);

		expect(order[0]).toBe('left');
		expect(order).toContain('queued');
	});

	it('keeps following its source when it refuses a queue', async () => {
		const deps = fixture();

		await send(deps, {
			command: 'setQueue',
			tracks: [
				{
					id: 't1',
				},
			],
		});

		expect(deps.joined).toEqual([]);
	});

	it('applies a queue command whose guard still matches', async () => {
		const deps = fixture();
		await queued(deps);

		await send(deps, {
			command: 'removeAt',
			trackId: 't2',
			trackIndex: 1,
		});

		expect(deps.playback.tracks.map((t) => t.id)).toEqual([
			't1',
			't3',
		]);
	});

	it('drops a queue command whose track has moved under it', async () => {
		const deps = fixture();
		await queued(deps);
		const settled = deps.version.current;

		const answer = await send(deps, {
			command: 'removeAt',
			trackId: 't2',
			trackIndex: 0,
		});

		expect(deps.playback.tracks.map((t) => t.id)).toEqual([
			't1',
			't2',
			't3',
		]);
		expect(answer.status).toBe(202);
		expect(deps.version.current).toBe(settled);
	});

	it('refuses a track array the server could not check', async () => {
		const deps = fixture();

		const answer = await send(deps, {
			command: 'setQueue',
			tracks: [
				{
					id: 't1',
				},
			],
		});

		expect(answer.status).toBe(400);
		expect(deps.playback.tracks).toEqual([]);
	});

	it('refuses a setQueue carrying no tracks at all', async () => {
		const deps = fixture();

		expect(
			(
				await send(deps, {
					command: 'setQueue',
				})
			).status,
		).toBe(400);
	});

	it('waits for the restore before acting, so it cannot be overwritten by it', async () => {
		const playback = new PlaybackStore();
		const version = makeStateVersion();
		let release = (): void => {};
		const restored = new Promise<void>((resolve) => {
			release = resolve;
		});

		playback.subscribe(() => version.bump());

		const answered = handleCommand(
			{
				assignment: makeAssignment(version),
				playback,
				queueOwner: makeQueueOwner(new InMemoryKeyValueStore()),
				restored,
				stream: {
					join: () => {},
				},
				version,
			},
			'{"command":"play"}',
		);
		await Promise.resolve();
		expect(playback.isPlaying).toBe(false);

		release();
		await answered;

		expect(playback.isPlaying).toBe(true);
	});

	describe('queue ownership', () => {
		it('claims the queue for the account that replaced it', async () => {
			const deps = fixture();

			await send(deps, {
				command: 'setQueue',
				tracks: TRACKS,
				userId: 'u1',
			});

			expect(deps.queueOwner.get()).toBe('u1');
		});

		// playTracks notifies synchronously, so an owner claimed after it is claimed too late: the
		// first track of every queue resolves as though the player had no credential.
		it('has claimed the queue before the store announces it', async () => {
			const deps = fixture();
			const ownerWhenAnnounced: Array<string | null> = [];

			deps.playback.subscribe(() => ownerWhenAnnounced.push(deps.queueOwner.get()));

			await send(deps, {
				command: 'setQueue',
				tracks: TRACKS,
				userId: 'u1',
			});

			expect(ownerWhenAnnounced).not.toContain(null);
		});

		it('leaves the queue unowned when a replacement names no account', async () => {
			const deps = fixture();

			await send(deps, {
				command: 'setQueue',
				tracks: TRACKS,
			});

			expect(deps.queueOwner.get()).toBeNull();
		});

		// Replacing a queue takes it outright, so the previous owner does not keep it.
		it('takes the queue over from whoever owned it before', async () => {
			const deps = fixture();

			await send(deps, {
				command: 'setQueue',
				tracks: TRACKS,
				userId: 'u1',
			});
			await send(deps, {
				command: 'setQueue',
				tracks: TRACKS,
				userId: 'u2',
			});

			expect(deps.queueOwner.get()).toBe('u2');
		});

		it('drops the owner when a replacement empties the queue', async () => {
			const deps = fixture();

			await send(deps, {
				command: 'setQueue',
				tracks: TRACKS,
				userId: 'u1',
			});
			await send(deps, {
				command: 'setQueue',
				tracks: [],
				userId: 'u1',
			});

			expect(deps.queueOwner.get()).toBeNull();
		});

		it('claims an unowned queue for the account that added to it', async () => {
			const deps = fixture();

			await send(deps, {
				command: 'setQueue',
				tracks: TRACKS,
			});
			await send(deps, {
				command: 'addToQueue',
				tracks: [
					track('t4'),
				],
				userId: 'u1',
			});

			expect(deps.queueOwner.get()).toBe('u1');
		});

		// A guest queueing one track must not have the rest of the evening reported against them.
		it('does not take somebody else’s queue over by adding to it', async () => {
			const deps = fixture();

			await send(deps, {
				command: 'setQueue',
				tracks: TRACKS,
				userId: 'u1',
			});
			await send(deps, {
				command: 'addToQueue',
				tracks: [
					track('t4'),
				],
				userId: 'u2',
			});

			expect(deps.queueOwner.get()).toBe('u1');
		});

		it('claims an unowned queue for the account that played next on it', async () => {
			const deps = fixture();

			await send(deps, {
				command: 'setQueue',
				tracks: TRACKS,
			});
			await send(deps, {
				command: 'playNext',
				tracks: [
					track('t4'),
				],
				userId: 'u1',
			});

			expect(deps.queueOwner.get()).toBe('u1');
		});

		it('does not take a queue over by playing next on it', async () => {
			const deps = fixture();

			await send(deps, {
				command: 'setQueue',
				tracks: TRACKS,
				userId: 'u1',
			});
			await send(deps, {
				command: 'playNext',
				tracks: [
					track('t4'),
				],
				userId: 'u2',
			});

			expect(deps.queueOwner.get()).toBe('u1');
		});

		it('claims nothing when the tracks were refused', async () => {
			const deps = fixture();

			await send(deps, {
				command: 'setQueue',
				tracks: 'not tracks',
				userId: 'u1',
			});

			expect(deps.queueOwner.get()).toBeNull();
		});
	});

	describe('assignment', () => {
		it('is assigned by a queue', async () => {
			const deps = fixture();

			await queued(deps);

			expect(deps.assignment.assigned()).toBe(true);
		});

		it('is assigned by joining a source', async () => {
			const deps = fixture();

			await send(deps, {
				command: 'joinSource',
				host: '192.168.1.42',
				key: STREAM_KEY,
				port: 45891,
			});

			expect(deps.assignment.assigned()).toBe(true);
		});

		it('is assigned by leaving a source', async () => {
			const deps = fixture();

			await send(deps, {
				command: 'joinSource',
			});

			expect(deps.assignment.assigned()).toBe(true);
		});

		it('is not assigned by a command that only steers what it already holds', async () => {
			const deps = fixture();

			await send(deps, {
				command: 'play',
			});
			await send(deps, {
				command: 'seek',
				positionMs: 1000,
			});
			await send(deps, {
				command: 'setLoopMode',
				loopMode: 'track',
			});

			expect(deps.assignment.assigned()).toBe(false);
		});

		it('is not assigned by a queue it refused', async () => {
			const deps = fixture();

			await send(deps, {
				command: 'setQueue',
				tracks: 'not tracks',
			});

			expect(deps.assignment.assigned()).toBe(false);
		});
	});
});

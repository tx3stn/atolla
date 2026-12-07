import { describe, expect, it } from 'bun:test';
import { InMemoryKeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import { PlaybackStore } from 'atolla_player/src/stores/Playback';
import type { HttpServer, RequestHandler } from './Http';
import { makeMediaServerCredentials } from './MediaServerCredentials';
import { type MediaServerTransports, VerifyOutcomes } from './MediaServerTransports';
import { makeQueueOwner } from './QueueOwner';
import { attachServer, ROUTE, type ServerDeps } from './Server';
import { makeStateVersion } from './StateVersion';

const PAIR_CONFIRM_BODY = JSON.stringify({
	controllerId: 'c1',
	controllerName: 'Lounge tablet',
	token: '7c1e5a9b3d8f204617ca0be9352d8f7461a0c3d95e28b7f4016cad3928bf5e7d',
});

const STREAM_KEY = '3e9d1f7a5c0b8246e1d3f5a7c9b0e2d4f6a8c1e3b5d7f9a0c2e4b6d8f1a3c5e7';

const verifyingTransports: MediaServerTransports = {
	forUser: () => null,
	verify: () => Promise.resolve(VerifyOutcomes.verified),
};

function deps(): ServerDeps {
	const credentials = makeMediaServerCredentials(makeStateVersion());

	return {
		command: {
			assignment: { assign: () => {}, assigned: () => false },
			playback: new PlaybackStore(),
			queueOwner: makeQueueOwner(new InMemoryKeyValueStore()),
			restored: Promise.resolve(),
			stream: { join: () => {} },
			version: makeStateVersion(),
		},
		driver: { driver: { set: () => {} } },
		media: { fetchList: { rebuild: () => {}, setWindow: () => {} } },
		mediaServer: { credentials, transports: verifyingTransports, version: makeStateVersion() },
		pairConfirm: { secrets: new InMemoryKeyValueStore() },
		state: {
			assignment: { assign: () => {}, assigned: () => false },
			credentials,
			driver: { get: () => null },
			identity: { id: 'c2be50c9b97e1c53', name: 'Kitchen', tier: 'tight', version: '0.0.0' },
			now: () => 1758000000000,
			playback: new PlaybackStore(),
			queueOwner: makeQueueOwner(new InMemoryKeyValueStore()),
			restored: Promise.resolve(),
			stream: { source: () => undefined },
			version: makeStateVersion(),
		},
		streamKey: STREAM_KEY,
	};
}

function fakeHttpServer(answers: Array<{ body: string; requestId: number; status: number }>) {
	let handler: RequestHandler | undefined;

	const httpServer: HttpServer = {
		localAddress: () => '192.168.1.42',
		respond: (requestId, status, body) => {
			answers.push({ body, requestId, status });
			return true;
		},
		setControllersPath: () => {},
		setFetchList: () => {},
		setHandler: (given) => {
			handler = given;
		},
		setHelloBody: () => {},
		setLogLevel: () => {},
		setMedia: () => {},
		setPairingCodePath: () => {},
		start: (_host, port) => port,
		stop: () => {},
	};

	return { dispatch: (...args: Parameters<RequestHandler>) => handler?.(...args), httpServer };
}

describe('attachServer', () => {
	it('answers the request it was dispatched, against its id', async () => {
		const answers: Array<{ body: string; requestId: number; status: number }> = [];
		const { dispatch, httpServer } = fakeHttpServer(answers);

		attachServer(httpServer, deps());
		dispatch(4242, ROUTE.state, '/state', '');
		await settled();

		expect(answers[0]?.requestId).toBe(4242);
		expect(answers[0]?.status).toBe(200);
	});

	it('answers a request whose handler works asynchronously', async () => {
		const answers: Array<{ body: string; requestId: number; status: number }> = [];
		const { dispatch, httpServer } = fakeHttpServer(answers);

		attachServer(httpServer, deps());
		dispatch(7, ROUTE.pairConfirm, '/pair/confirm', PAIR_CONFIRM_BODY);
		await settled();

		expect(answers).toEqual([{ body: '', requestId: 7, status: 204 }]);
	});

	it('answers the key its audio stream admits members with', async () => {
		const answers: Array<{ body: string; requestId: number; status: number }> = [];
		const { dispatch, httpServer } = fakeHttpServer(answers);

		attachServer(httpServer, deps());
		dispatch(11, ROUTE.streamKey, '/stream-key', '');
		await settled();

		expect(answers).toEqual([
			{ body: JSON.stringify({ key: STREAM_KEY }), requestId: 11, status: 200 },
		]);
	});

	it('hands the window a controller puts to the fetch list', async () => {
		const answers: Array<{ body: string; requestId: number; status: number }> = [];
		const windows: Array<Array<string>> = [];
		const { dispatch, httpServer } = fakeHttpServer(answers);

		attachServer(httpServer, {
			...deps(),
			media: {
				fetchList: {
					rebuild: () => {},
					setWindow: (trackIds) => {
						windows.push(trackIds);
					},
				},
			},
		});
		dispatch(12, ROUTE.media, '/media', JSON.stringify({ trackIds: ['t1', 't2'] }));
		await settled();

		expect(windows).toEqual([['t1', 't2']]);
		expect(answers).toEqual([{ body: '', requestId: 12, status: 204 }]);
	});

	it('keeps the controller it is told drives the player', async () => {
		const answers: Array<{ body: string; requestId: number; status: number }> = [];
		const phone = { controllerId: 'phone-1', controllerName: 'pixel 8' };
		const told: Array<unknown> = [];
		const { dispatch, httpServer } = fakeHttpServer(answers);

		attachServer(httpServer, {
			...deps(),
			driver: {
				driver: {
					set: (driver) => {
						told.push(driver);
					},
				},
			},
		});
		dispatch(13, ROUTE.driver, '/driver', JSON.stringify(phone));
		await settled();

		expect(told).toEqual([phone]);
		expect(answers).toEqual([{ body: '', requestId: 13, status: 204 }]);
	});

	it('still answers when a handler rejects, so the connection is not left waiting', async () => {
		const answers: Array<{ body: string; requestId: number; status: number }> = [];
		const { dispatch, httpServer } = fakeHttpServer(answers);

		attachServer(httpServer, deps());
		dispatch(9, ROUTE.pairConfirm, '/pair/confirm', 'not json');
		await settled();

		expect(answers).toEqual([{ body: '', requestId: 9, status: 500 }]);
	});
});

function settled(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

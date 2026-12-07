import { getLogger } from 'atolla_core/src/services/Logger';
import type { StreamKeyAnswer } from 'atolla_sync/src/api/generated';
import type { Answer, HttpServer } from './Http';
import { type CommandDeps, handleCommand } from './routes/Command';
import { type DriverDeps, handleDriver } from './routes/Driver';
import { handleMedia, type MediaDeps } from './routes/Media';
import { handleMediaServer, type MediaServerDeps } from './routes/MediaServer';
import { handlePairConfirm, type PairConfirmDeps } from './routes/PairConfirm';
import { handleState, type StateDeps } from './routes/State';

export const ROUTE = {
	command: 2,
	driver: 10,
	hello: 0,
	media: 8,
	mediaServer: 4,
	pairConfirm: 9,
	state: 3,
	streamKey: 6,
} as const;

export interface ServerDeps {
	command: CommandDeps;
	driver: DriverDeps;
	media: MediaDeps;
	mediaServer: MediaServerDeps;
	pairConfirm: PairConfirmDeps;
	state: StateDeps;
	streamKey: string;
}

const log = getLogger('server-js');

export function attachServer(httpServer: HttpServer, deps: ServerDeps): void {
	httpServer.setHandler((requestId, route, target, body) => {
		let answer: Promise<Answer>;

		switch (route) {
			case ROUTE.command:
				answer = handleCommand(deps.command, body);
				break;

			case ROUTE.driver:
				answer = handleDriver(deps.driver, body);
				break;

			case ROUTE.media:
				answer = handleMedia(deps.media, body);
				break;

			case ROUTE.mediaServer:
				answer = handleMediaServer(deps.mediaServer, body);
				break;

			case ROUTE.pairConfirm:
				answer = handlePairConfirm(deps.pairConfirm, body);
				break;

			case ROUTE.state:
				answer = handleState(deps.state, target);
				break;

			case ROUTE.streamKey:
				answer = Promise.resolve({
					body: JSON.stringify({ key: deps.streamKey } satisfies StreamKeyAnswer),
					status: 200,
				});
				break;

			default:
				log.warn('route not implemented', { bodyBytes: body.length, route, target });
				answer = Promise.resolve({ body: '', status: 501 });
		}

		answer.then(
			(resolved) => {
				httpServer.respond(requestId, resolved.status, resolved.body);
			},
			(error: unknown) => {
				log.error('route threw', { error: String(error), route, target });
				httpServer.respond(requestId, 500, '');
			},
		);
	});
}

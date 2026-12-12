import type { LogLevel } from 'atolla_core/src/services/Logger';

// The answer goes back through `respond` and need not be on this call: the connection waits.
export interface Answer {
	body: string;
	status: number;
}

export type RequestHandler = (
	requestId: number,
	route: number,
	target: string,
	body: string,
) => void;

export interface HttpServer {
	localAddress: () => string;
	respond: (requestId: number, status: number, body: string) => boolean;
	setAllowedNetworks: (networks: ReadonlyArray<string>) => void;
	setControllersPath: (path: string) => void;
	setFetchList: (list: string) => void;
	setHandler: (handler: RequestHandler) => void;
	setHelloBody: (body: string) => void;
	setLogLevel: (level: LogLevel) => void;
	setMedia: (path: string, capacityBytes: number) => void;
	setPairingCodePath: (path: string) => void;
	start: (host: string, port: number) => number;
	stop: () => void;
}

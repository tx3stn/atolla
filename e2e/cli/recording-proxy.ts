import { type AddressInfo, connect, createServer, type Socket } from 'node:net';

export interface RecordingProxy {
	baseUrl: string;
	carries: (text: string) => boolean;
	stop: () => Promise<void>;
}

interface Recording {
	received: Array<Buffer>;
	sent: Array<Buffer>;
}

export function startRecordingProxy(targetPort: number): Promise<RecordingProxy> {
	const recordings: Array<Recording> = [];
	const sockets = new Set<Socket>();

	const track = (socket: Socket): void => {
		sockets.add(socket);
		socket.on('close', () => sockets.delete(socket));
		socket.on('error', () => {});
	};

	const server = createServer((client) => {
		const upstream = connect(targetPort, '127.0.0.1');
		const recording: Recording = {
			received: [],
			sent: [],
		};

		recordings.push(recording);
		track(client);
		track(upstream);

		client.on('data', (chunk: Buffer) => recording.sent.push(chunk));
		upstream.on('data', (chunk: Buffer) => recording.received.push(chunk));
		client.on('close', () => upstream.destroy());
		upstream.on('close', () => client.destroy());
		client.pipe(upstream);
		upstream.pipe(client);
	});

	const carries = (text: string): boolean =>
		recordings.some(
			({ received, sent }) =>
				Buffer.concat(sent).includes(text) || Buffer.concat(received).includes(text),
		);

	const stop = (): Promise<void> => {
		for (const socket of sockets) {
			socket.destroy();
		}

		return new Promise((resolve) => server.close(() => resolve()));
	};

	return new Promise((resolve) => {
		server.listen(0, '127.0.0.1', () => {
			const { port } = server.address() as AddressInfo;

			resolve({
				baseUrl: `http://127.0.0.1:${port}`,
				carries,
				stop,
			});
		});
	});
}

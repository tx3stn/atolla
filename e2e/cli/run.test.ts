import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Cli, type Daemon, playerConfig } from './cli';

// away from the 45889 default, so a daemon left running on this machine cannot make these pass
const PORT = 45991;
const AUDIO_PORT = 45990;
const CLOCK_PORT = 45989;

const OTHER_PORTS = {
	audioPort: 45980,
	clockPort: 45961,
	port: 45981,
};

describe('atolla run', () => {
	let cli: Cli;
	let daemon: Daemon | undefined;
	let dir: string;

	beforeEach(() => {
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

		cli = new Cli({
			config: configPath,
		});
	});

	afterEach(async () => {
		await daemon?.stop();
		daemon = undefined;
		rmSync(dir, {
			force: true,
			recursive: true,
		});
	});

	it('serves the control port it was configured with', async () => {
		daemon = await cli.run();

		const response = await fetch(`http://127.0.0.1:${PORT}/`);

		expect(response.status).toBe(404);
	});

	it('listens on its control, audio and clock ports and nothing else', async () => {
		daemon = await cli.run();

		expect(listening(daemon.pid)).toEqual([
			`tcp 127.0.0.1:${AUDIO_PORT}`,
			`tcp 127.0.0.1:${PORT}`,
			`udp 127.0.0.1:${CLOCK_PORT}`,
		]);
	});

	it('keeps serving after a request', async () => {
		daemon = await cli.run();

		await fetch(`http://127.0.0.1:${PORT}/one`);
		const second = await fetch(`http://127.0.0.1:${PORT}/two`);

		expect(second.status).toBe(404);
	});

	// The whole bridge in one assertion: TypeScript built this body and the server serves it.
	it('identifies itself on /hello without a credential', async () => {
		daemon = await cli.run();

		const response = await fetch(`http://127.0.0.1:${PORT}/hello`);

		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toBe('application/json');
		expect(await response.json()).toEqual({
			apiVersions: [
				1,
			],
			audioPort: AUDIO_PORT,
			id: expect.stringMatching(/^[0-9a-f]{16}$/),
			name: 'Kitchen',
			tier: 'tight',
			v: 1,
			version: expect.any(String),
		});
	});

	// A panic in a connection thread aborts the process.
	it('keeps running after requests it has no route for', async () => {
		daemon = await cli.run();

		const hostile: Array<RequestInit> = [
			{
				method: 'POST',
			},
			{
				method: 'PUT',
			},
			{
				method: 'DELETE',
			},
			{
				headers: {
					Expect: '100-continue',
				},
				method: 'POST',
			},
			{
				body: 'x',
				headers: {
					'Transfer-Encoding': 'chunked',
				},
				method: 'POST',
			},
		];

		for (const init of hostile) {
			await fetch(`http://127.0.0.1:${PORT}/hello`, init).catch(() => undefined);
		}

		const response = await fetch(`http://127.0.0.1:${PORT}/hello`);

		expect(response.status).toBe(200);
	});

	// 503 means nothing was attached to handle the route and 504 means it never replied, so
	// neither would show the request reaching JavaScript. What it answers is the route's business.
	it('answers a request that has to cross into JavaScript', async () => {
		daemon = await cli.run();

		const response = await fetch(`http://127.0.0.1:${PORT}/pair`, {
			method: 'POST',
		});

		expect(response.status).not.toBe(503);
		expect(response.status).not.toBe(504);
		expect(await response.json()).toBeDefined();
	});

	it('stops listening once the daemon exits', async () => {
		daemon = await cli.run();

		await daemon.stop();

		expect(fetch(`http://127.0.0.1:${PORT}/`)).rejects.toThrow();
	});

	it('refuses to run on a control port another daemon is using', async () => {
		daemon = await cli.run();

		const second = secondCli(dir, {
			...OTHER_PORTS,
			port: PORT,
		});

		await expect(second.run()).rejects.toThrow(`atolla run: port ${PORT} is already in use`);
	});

	it('refuses to run on an audio port another daemon is using', async () => {
		daemon = await cli.run();

		const second = secondCli(dir, {
			...OTHER_PORTS,
			audioPort: AUDIO_PORT,
		});

		await expect(second.run()).rejects.toThrow(
			`atolla run: audioPort ${AUDIO_PORT} is already in use`,
		);
	});

	it('refuses to run on a clock port another daemon is using', async () => {
		daemon = await cli.run();

		const second = secondCli(dir, {
			...OTHER_PORTS,
			clockPort: CLOCK_PORT,
		});

		await expect(second.run()).rejects.toThrow(
			`atolla run: clockPort ${CLOCK_PORT} is already in use`,
		);
	});
});

function secondCli(
	dir: string,
	ports: {
		audioPort: number;
		clockPort: number;
		port: number;
	},
): Cli {
	const configPath = join(dir, 'second', 'player.json');

	mkdirSync(dirname(configPath), {
		recursive: true,
	});
	writeFileSync(
		configPath,
		playerConfig({
			audioDevice: 'none',
			bindAddress: '127.0.0.1',
			dataDir: join(dir, 'second', 'data'),
			language: 'en',
			mediaCacheDir: join(dir, 'second', 'data', 'media'),
			name: 'Lounge',
			...ports,
		}),
	);

	return new Cli({
		config: configPath,
	});
}

function listening(pid: number): Array<string> {
	return [
		...sockets(pid, 'tcp', [
			'-iTCP',
			'-sTCP:LISTEN',
		]),
		...sockets(pid, 'udp', [
			'-iUDP',
		]),
	].sort();
}

function sockets(pid: number, protocol: string, selection: Array<string>): Array<string> {
	const result = spawnSync(
		'lsof',
		[
			'-nP',
			'-a',
			'-p',
			String(pid),
			...selection,
			'-F',
			'n',
		],
		{
			encoding: 'utf8',
		},
	);
	if (result.error !== undefined) {
		throw result.error;
	}

	return result.stdout
		.split('\n')
		.filter((line) => line.startsWith('n'))
		.map((line) => `${protocol} ${line.slice(1)}`);
}

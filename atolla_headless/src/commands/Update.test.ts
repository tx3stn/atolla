import { describe, expect, it } from 'bun:test';
import { type InternalError, isErrorConst } from 'atolla_core/src/utils/Errors';
import Strings from 'atolla_headless/src/Strings';
import type { HTTPResponse } from 'valdi_http/src/HTTPTypes';
import type { IHTTPClient } from 'valdi_http/src/IHTTPClient';
import { makeTerminal } from '../terminal/Terminal';
import { INSTALL_RESULT, type Updater } from '../Update';
import { parseArguments } from './Arguments';
import type { CommandContext } from './Command';
import { CLI_ERROR } from './Errors';
import { CmdUpdate } from './Update';

const LATEST_RELEASE_URL = 'https://api.github.com/repos/tx3stn/atolla/releases/latest';
const DOWNLOAD_URL = 'https://github.com/tx3stn/atolla/releases/download/1.3.0/atolla-linux-arm64';
const BINARY_PATH = '/usr/local/bin/atolla';
const RELEASE_BYTES = new TextEncoder().encode('release');
const DIGEST = '5f0a5f8a5c58b7b2c2d1e0f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9';

interface Asset {
	browser_download_url: string;
	digest: string | null;
	name: string;
	state: string;
}

type Answer = Partial<HTTPResponse> | Error;

function asset(overrides: Partial<Asset> = {}): Asset {
	return {
		browser_download_url: DOWNLOAD_URL,
		digest: `sha256:${DIGEST}`,
		name: 'atolla-linux-arm64',
		state: 'uploaded',
		...overrides,
	};
}

function json(value: unknown, statusCode = 200): Answer {
	return {
		body: new TextEncoder().encode(JSON.stringify(value)),
		statusCode,
	};
}

function release(
	tag: string,
	assets: Array<Asset> = [
		asset(),
	],
): Answer {
	return json({
		assets,
		tag_name: tag,
	});
}

function harness(
	answers: Array<Answer>,
	options: {
		platform?: string;
		result?: number;
		version?: string;
	} = {},
) {
	const installs: Array<{
		digest: string;
		path: string;
		release: Uint8Array;
		version: string;
	}> = [];
	const lines: Array<string> = [];
	const requested: Array<string> = [];

	const client = {
		get: (pathOrUrl: string) => {
			requested.push(pathOrUrl);
			const answer = answers.shift();
			if (answer === undefined) {
				throw new Error('no queued response');
			}

			return answer instanceof Error
				? Promise.reject(answer)
				: Promise.resolve({
						headers: {},
						statusCode: 200,
						...answer,
					});
		},
	};

	const update: Updater = {
		executablePath: () => BINARY_PATH,
		install: (path, bytes, digest, version) => {
			installs.push({
				digest,
				path,
				release: bytes,
				version,
			});
			return options.result ?? INSTALL_RESULT.installed;
		},
		platform: () => options.platform ?? 'linux-arm64',
	};

	const run = () =>
		CmdUpdate.run({
			args: parseArguments([], CmdUpdate.flags),
			makeHttpClient: (_baseUrl: string) => client as unknown as IHTTPClient,
			terminal: makeTerminal((text) => lines.push(text.replace(/\n$/, '')), false),
			update,
			version: options.version ?? '1.2.0',
		} as CommandContext);

	return {
		installs,
		lines,
		requested,
		run,
	};
}

async function failure(run: () => Promise<number>): Promise<InternalError<string>> {
	try {
		await run();
	} catch (error) {
		if (isErrorConst(error) && error.err === CLI_ERROR.err) {
			return error;
		}

		throw error;
	}

	throw new Error('expected a cli error');
}

describe('CmdUpdate', () => {
	it('refuses a dev build without asking github', async () => {
		const { requested, run } = harness([], {
			version: '0.4.5-dev-a1b2c3d',
		});

		expect((await failure(run)).detail).toBe(Strings.errorUpdateDevBuild('0.4.5-dev-a1b2c3d'));
		expect(requested).toEqual([]);
	});

	it('refuses the unstamped 0.0.0 placeholder without asking github', async () => {
		const { requested, run } = harness([], {
			version: '0.0.0',
		});

		expect((await failure(run)).detail).toBe(Strings.errorUpdateDevBuild('0.0.0'));
		expect(requested).toEqual([]);
	});

	it('asks github for the latest release', async () => {
		const { requested, run } = harness([
			release('1.2.0'),
		]);

		await run();

		expect(requested).toEqual([
			LATEST_RELEASE_URL,
		]);
	});

	it('says it is up to date when the latest release is the running version', async () => {
		const { installs, lines, run } = harness([
			release('1.2.0'),
		]);

		expect(await run()).toBe(0);
		expect(lines).toEqual([
			Strings.updateUpToDate('1.2.0'),
		]);
		expect(installs).toEqual([]);
	});

	it('says it is up to date when the latest release is older than the running version', async () => {
		const { installs, lines, run } = harness([
			release('1.1.9'),
		]);

		expect(await run()).toBe(0);
		expect(lines).toEqual([
			Strings.updateUpToDate('1.2.0'),
		]);
		expect(installs).toEqual([]);
	});

	it('compares each part of the version as a number', async () => {
		const { installs, run } = harness(
			[
				release('1.10.0'),
				{
					body: RELEASE_BYTES,
				},
			],
			{
				version: '1.9.0',
			},
		);

		await run();

		expect(installs.map((install) => install.version)).toEqual([
			'1.10.0',
		]);
	});

	it('downloads the asset for its platform and installs it over its own binary', async () => {
		const { installs, requested, run } = harness([
			release('1.3.0', [
				asset({
					name: 'atolla-linux-amd64',
				}),
				asset(),
			]),
			{
				body: RELEASE_BYTES,
			},
		]);

		await run();

		expect(requested).toEqual([
			LATEST_RELEASE_URL,
			DOWNLOAD_URL,
		]);
		expect(installs).toEqual([
			{
				digest: DIGEST,
				path: BINARY_PATH,
				release: RELEASE_BYTES,
				version: '1.3.0',
			},
		]);
	});

	it('says what it updated and that atolla needs a restart, the same on every platform', async () => {
		for (const [platform, assetName] of [
			[
				'linux-arm64',
				'atolla-linux-arm64',
			],
			[
				'macos-arm64',
				'atolla-macos-arm64',
			],
		]) {
			const { lines, run } = harness(
				[
					release('1.3.0', [
						asset({
							name: assetName,
						}),
					]),
					{
						body: RELEASE_BYTES,
					},
				],
				{
					platform,
				},
			);

			expect(await run()).toBe(0);
			expect(lines).toEqual([
				Strings.updateInstalled('1.2.0', '1.3.0'),
				Strings.updateRestart(),
			]);
		}
	});

	it('reports a release with no build for its platform', async () => {
		const { installs, run } = harness([
			release('1.3.0', [
				asset({
					name: 'atolla-linux-amd64',
				}),
			]),
		]);

		expect((await failure(run)).detail).toBe(Strings.errorUpdateNoBuild('1.3.0', 'linux-arm64'));
		expect(installs).toEqual([]);
	});

	it('reports a release whose build has not finished uploading as having no build', async () => {
		const { installs, run } = harness([
			release('1.3.0', [
				asset({
					state: 'starter',
				}),
			]),
		]);

		expect((await failure(run)).detail).toBe(Strings.errorUpdateNoBuild('1.3.0', 'linux-arm64'));
		expect(installs).toEqual([]);
	});

	it('reports a build with no sha256 digest as having no build', async () => {
		const { installs, run } = harness([
			release('1.3.0', [
				asset({
					digest: null,
				}),
			]),
		]);

		expect((await failure(run)).detail).toBe(Strings.errorUpdateNoBuild('1.3.0', 'linux-arm64'));
		expect(installs).toEqual([]);
	});

	it('reports a 403 from github as rate limiting', async () => {
		const { run } = harness([
			{
				statusCode: 403,
			},
		]);

		expect((await failure(run)).detail).toBe(Strings.errorUpdateRateLimited());
	});

	it('reports a 429 from github as rate limiting', async () => {
		const { run } = harness([
			{
				statusCode: 429,
			},
		]);

		expect((await failure(run)).detail).toBe(Strings.errorUpdateRateLimited());
	});

	it('reports a server error from github as unable to check', async () => {
		const { run } = harness([
			{
				statusCode: 500,
			},
		]);

		expect((await failure(run)).detail).toBe(Strings.errorUpdateUnreachable());
	});

	it('reports a network failure as unable to check', async () => {
		const { run } = harness([
			new Error('could not resolve host'),
		]);

		expect((await failure(run)).detail).toBe(Strings.errorUpdateUnreachable());
	});

	it('reports a body that is not a release as unable to check', async () => {
		const { run } = harness([
			json({
				message: 'Not Found',
			}),
		]);

		expect((await failure(run)).detail).toBe(Strings.errorUpdateUnreachable());
	});

	it('installs nothing when the download fails', async () => {
		const { installs, run } = harness([
			release('1.3.0'),
			{
				statusCode: 404,
			},
		]);

		expect((await failure(run)).detail).toBe(Strings.errorUpdateDownloadFailed('1.3.0'));
		expect(installs).toEqual([]);
	});

	it('installs nothing when the download does not arrive', async () => {
		const { installs, run } = harness([
			release('1.3.0'),
			new Error('connection reset'),
		]);

		expect((await failure(run)).detail).toBe(Strings.errorUpdateDownloadFailed('1.3.0'));
		expect(installs).toEqual([]);
	});

	it('reports a download that does not match its digest', async () => {
		const { run } = harness(
			[
				release('1.3.0'),
				{
					body: RELEASE_BYTES,
				},
			],
			{
				result: INSTALL_RESULT.digestMismatch,
			},
		);

		expect((await failure(run)).detail).toBe(Strings.errorUpdateChecksum());
	});

	it('reports a binary it has no permission to replace', async () => {
		const { run } = harness(
			[
				release('1.3.0'),
				{
					body: RELEASE_BYTES,
				},
			],
			{
				result: INSTALL_RESULT.permissionDenied,
			},
		);

		expect((await failure(run)).detail).toBe(Strings.errorUpdatePermission(BINARY_PATH));
	});

	it('reports a release that does not run on this system', async () => {
		const { run } = harness(
			[
				release('1.3.0'),
				{
					body: RELEASE_BYTES,
				},
			],
			{
				result: INSTALL_RESULT.wontRun,
			},
		);

		expect((await failure(run)).detail).toBe(Strings.errorUpdateWontRun('1.3.0'));
	});

	it('reports any other install failure', async () => {
		const { run } = harness(
			[
				release('1.3.0'),
				{
					body: RELEASE_BYTES,
				},
			],
			{
				result: INSTALL_RESULT.failed,
			},
		);

		expect((await failure(run)).detail).toBe(Strings.errorUpdateFailed('1.3.0'));
	});
});

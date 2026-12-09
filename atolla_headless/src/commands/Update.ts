import Strings from 'atolla_headless/src/Strings';
import type { HTTPResponse } from 'valdi_http/src/HTTPTypes';
import type { IHTTPClient } from 'valdi_http/src/IHTTPClient';
import { INSTALL_RESULT } from '../Update';
import type { Cmd, CommandContext } from './Command';
import { CLI_ERROR } from './Errors';

const GITHUB_API = 'https://api.github.com/';
const LATEST_RELEASE_URL = `${GITHUB_API}repos/tx3stn/atolla/releases/latest`;
const DIGEST_PREFIX = 'sha256:';
const PLACEHOLDER_VERSION = '0.0.0';
const RATE_LIMITED_STATUSES = [403, 429];
const RELEASE_VERSION = /^(\d+)\.(\d+)\.(\d+)$/;

interface GitHubAsset {
	browser_download_url: string;
	digest: string | null;
	name: string;
	state: string;
}

interface GitHubRelease {
	assets: Array<GitHubAsset>;
	tag_name: string;
}

type Version = [number, number, number];

export const CmdUpdate = {
	flags: {},
	helpTextLong: Strings.updateHelpLong,
	helpTextShort: Strings.updateHelpShort,
	run: async ({ makeHttpClient, terminal, update, version }: CommandContext): Promise<number> => {
		const running = releaseVersion(version);
		if (running === undefined || version === PLACEHOLDER_VERSION) {
			throw CLI_ERROR.withDetail(Strings.errorUpdateDevBuild(version));
		}

		const client = makeHttpClient(GITHUB_API);
		const latest = await latestRelease(client);
		const latestVersion = releaseVersion(latest.tag_name);

		if (latestVersion === undefined || !isNewer(latestVersion, running)) {
			terminal.write(Strings.updateUpToDate(version));
			return 0;
		}

		const platform = update.platform();
		const asset = latest.assets.find((candidate) => candidate.name === `atolla-${platform}`);
		const digest = asset?.digest;

		if (asset === undefined || asset.state !== 'uploaded' || !digest?.startsWith(DIGEST_PREFIX)) {
			throw CLI_ERROR.withDetail(Strings.errorUpdateNoBuild(latest.tag_name, platform));
		}

		const release = await download(client, asset.browser_download_url, latest.tag_name);
		const path = update.executablePath();

		throwIfNotInstalled(
			update.install(path, release, digest.slice(DIGEST_PREFIX.length), latest.tag_name),
			path,
			latest.tag_name,
		);

		terminal.write(Strings.updateInstalled(version, latest.tag_name));
		terminal.write(
			platform.startsWith('linux-') ? Strings.updateRestartLinux() : Strings.updateRestartMacos(),
		);

		return 0;
	},
} satisfies Cmd;

async function download(client: IHTTPClient, url: string, release: string): Promise<Uint8Array> {
	const response = await fetched(client, url);
	if (response?.statusCode !== 200 || response.body === undefined) {
		throw CLI_ERROR.withDetail(Strings.errorUpdateDownloadFailed(release));
	}

	return response.body;
}

async function fetched(client: IHTTPClient, url: string): Promise<HTTPResponse | undefined> {
	try {
		return await client.get(url);
	} catch {
		return undefined;
	}
}

function isNewer(latest: Version, running: Version): boolean {
	const [major, minor, patch] = latest;
	const [runningMajor, runningMinor, runningPatch] = running;

	if (major !== runningMajor) {
		return major > runningMajor;
	}

	if (minor !== runningMinor) {
		return minor > runningMinor;
	}

	return patch > runningPatch;
}

async function latestRelease(client: IHTTPClient): Promise<GitHubRelease> {
	const response = await fetched(client, LATEST_RELEASE_URL);

	if (response !== undefined && RATE_LIMITED_STATUSES.includes(response.statusCode)) {
		throw CLI_ERROR.withDetail(Strings.errorUpdateRateLimited());
	}

	const release = response?.statusCode === 200 ? parsedRelease(response.body) : undefined;
	if (release === undefined) {
		throw CLI_ERROR.withDetail(Strings.errorUpdateUnreachable());
	}

	return release;
}

function parsedRelease(body: Uint8Array | undefined): GitHubRelease | undefined {
	if (body === undefined) {
		return undefined;
	}

	try {
		const release = JSON.parse(new TextDecoder().decode(body)) as Partial<GitHubRelease>;

		return typeof release.tag_name === 'string' && Array.isArray(release.assets)
			? (release as GitHubRelease)
			: undefined;
	} catch {
		return undefined;
	}
}

function releaseVersion(text: string): Version | undefined {
	const match = RELEASE_VERSION.exec(text);

	return match === null ? undefined : [Number(match[1]), Number(match[2]), Number(match[3])];
}

function throwIfNotInstalled(result: number, path: string, release: string): void {
	switch (result) {
		case INSTALL_RESULT.installed:
			return;
		case INSTALL_RESULT.digestMismatch:
			throw CLI_ERROR.withDetail(Strings.errorUpdateChecksum());
		case INSTALL_RESULT.permissionDenied:
			throw CLI_ERROR.withDetail(Strings.errorUpdatePermission(path));
		case INSTALL_RESULT.wontRun:
			throw CLI_ERROR.withDetail(Strings.errorUpdateWontRun(release));
		default:
			throw CLI_ERROR.withDetail(Strings.errorUpdateFailed(release));
	}
}

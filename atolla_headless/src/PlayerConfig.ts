import { DEFAULT_LANGUAGE, LANGUAGE_OPTIONS, type LanguageCode } from 'atolla_core/src/Language';
import { LOG_LEVELS, type LogLevel } from 'atolla_core/src/services/Logger';
import Strings from 'atolla_headless/src/Strings';
import { CLI_ERROR } from './commands/Errors';
import { ensureDirectory } from './EnsureDirectory';

export const CONFIG_SCHEMA_URL =
	'https://raw.githubusercontent.com/tx3stn/atolla/refs/heads/main/atolla_headless/schema.json';
export const DEFAULT_ALLOWED_NETWORKS: ReadonlyArray<string> = [
	'127.0.0.0/8',
	'10.0.0.0/8',
	'172.16.0.0/12',
	'192.168.0.0/16',
	'169.254.0.0/16',
	'100.64.0.0/10',
];
export const DEFAULT_AUDIO_DEVICE = 'default';

// Decodes and keeps time without an output device, for hardware that has none.
export const SILENT_AUDIO_DEVICE = 'none';
export const DEFAULT_AUDIO_PORT = 45891;
export const DEFAULT_BIND_ADDRESS = '0.0.0.0';
export const DEFAULT_CLOCK_PORT = 45890;
export const DEFAULT_LOG_LEVEL: LogLevel = 'info';
export const DEFAULT_MEDIA_CACHE_GB = 3;
export const DEFAULT_PORT = 45889;
export const DEFAULT_STREAM_LATENCY_MS = 200;
export const MAX_ALLOWED_NETWORKS = 64;

const NETWORK_PATTERN =
	/^((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\/(3[0-2]|[12]?\d))?$/;

export interface PlayerConfig {
	allowedNetworks: ReadonlyArray<string>;
	audioDevice: string;
	audioPort: number;
	bindAddress: string;
	clockPort: number;
	dataDir: string;
	language: LanguageCode;
	logLevel: LogLevel;
	mediaCacheDir: string;
	mediaCacheGb: number;
	name: string;
	port: number;
	streamLatencyMs: number;
}

// the subset of valdi's file_system this needs, so the store can be tested without the native module
export interface ConfigFiles {
	createDirectorySync(path: string, createIntermediates: boolean): boolean;
	readFileSync(
		path: string,
		options?: {
			encoding?: 'utf8';
		},
	): string | ArrayBuffer;
	writeFileSync(path: string, data: string): void;
}

export interface ConfigStore {
	path: string;
	read(): PlayerConfig | undefined;
	searched: ReadonlyArray<string>;
	write(config: PlayerConfig): void;
}

export function makeConfigStore(
	files: ConfigFiles,
	path: string,
	searched: ReadonlyArray<string> = [
		path,
	],
): ConfigStore {
	return {
		path,
		read: () => {
			let raw: string;
			try {
				raw = files.readFileSync(path, {
					encoding: 'utf8',
				}) as string;
			} catch {
				return undefined;
			}

			return parse(raw, path);
		},
		searched,
		write: (config) => {
			const directory = path.substring(0, path.lastIndexOf('/'));
			if (directory !== '') {
				ensureDirectory(files, directory);
			}

			files.writeFileSync(
				path,
				`${JSON.stringify(
					{
						$schema: CONFIG_SCHEMA_URL,
						...config,
					},
					null,
					'\t',
				)}\n`,
			);
		},
	};
}

export function missingConfigError(config: ConfigStore) {
	const [first, second] = config.searched;

	return CLI_ERROR.withDetail(
		second === undefined
			? Strings.errorConfigMissing(first)
			: Strings.errorConfigMissingEither(first, second),
	);
}

export function readLanguage(value: string | undefined): LanguageCode {
	if (value === undefined) {
		return DEFAULT_LANGUAGE;
	}
	if (!isLanguageCode(value)) {
		throw CLI_ERROR.withDetail(Strings.errorUnknownLanguage(value));
	}

	return value;
}

export function readLogLevel(value: string): LogLevel {
	if (!isLogLevel(value)) {
		throw CLI_ERROR.withDetail(Strings.errorUnknownLogLevel(value));
	}

	return value;
}

export function readPort(value: string): number {
	const port = Number(value);
	if (!isPort(port)) {
		throw CLI_ERROR.withDetail(Strings.errorInvalidPort(value));
	}

	return port;
}

export function mediaCacheBytes(config: PlayerConfig): number {
	return Math.round(config.mediaCacheGb * 1_000_000_000);
}

export function pairingDir(config: PlayerConfig): string {
	return `${config.dataDir}/pairing`;
}

export function stateDir(config: PlayerConfig): string {
	return `${config.dataDir}/state`;
}

function isBindAddress(value: unknown): value is string {
	if (typeof value !== 'string') {
		return false;
	}

	const octets = value.split('.');

	return (
		octets.length === 4 && octets.every((octet) => /^\d{1,3}$/.test(octet) && Number(octet) <= 255)
	);
}

function isLanguageCode(value: unknown): value is LanguageCode {
	return LANGUAGE_OPTIONS.some((option) => option.code === value);
}

function isLogLevel(value: unknown): value is LogLevel {
	return LOG_LEVELS.some((level) => level === value);
}

function isMediaCacheGb(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isNetworkList(value: unknown): value is Array<string> {
	return (
		Array.isArray(value) &&
		value.length <= MAX_ALLOWED_NETWORKS &&
		value.every((entry) => typeof entry === 'string' && NETWORK_PATTERN.test(entry))
	);
}

function isPort(value: unknown): value is number {
	return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 65535;
}

function isStreamLatency(value: unknown): value is number {
	return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

function isText(value: unknown): value is string {
	return typeof value === 'string' && value !== '';
}

function parse(raw: string, path: string): PlayerConfig {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		throw CLI_ERROR.withDetail(Strings.errorConfigInvalid(path));
	}

	if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
		throw CLI_ERROR.withDetail(Strings.errorConfigInvalid(path));
	}

	const value = parsed as Record<string, unknown>;
	const problems: Array<string> = [];

	function field<T>(
		name: keyof PlayerConfig,
		valid: (candidate: unknown) => candidate is T,
		problem: (name: string) => string,
	): T {
		if (!(name in value)) {
			problems.push(Strings.configProblemMissing(name));
		} else if (!valid(value[name])) {
			problems.push(problem(name));
		}

		return value[name] as T;
	}

	const config: PlayerConfig = {
		allowedNetworks: field('allowedNetworks', isNetworkList, (name) =>
			Strings.configProblemNetworks(name, `${MAX_ALLOWED_NETWORKS}`),
		),
		audioDevice: field('audioDevice', isText, Strings.configProblemText),
		audioPort: field('audioPort', isPort, Strings.configProblemPort),
		bindAddress: field('bindAddress', isBindAddress, Strings.configProblemAddress),
		clockPort: field('clockPort', isPort, Strings.configProblemPort),
		dataDir: field('dataDir', isText, Strings.configProblemText),
		language: field('language', isLanguageCode, (name) =>
			Strings.configProblemOneOf(name, LANGUAGE_OPTIONS.map((option) => option.code).join(', ')),
		),
		logLevel: field('logLevel', isLogLevel, (name) =>
			Strings.configProblemOneOf(name, LOG_LEVELS.join(', ')),
		),
		mediaCacheDir: field('mediaCacheDir', isText, Strings.configProblemText),
		mediaCacheGb: field('mediaCacheGb', isMediaCacheGb, Strings.configProblemAboveZero),
		name: field('name', isText, Strings.configProblemText),
		port: field('port', isPort, Strings.configProblemPort),
		streamLatencyMs: field('streamLatencyMs', isStreamLatency, Strings.configProblemWholeNumber),
	};

	if (problems.length > 0) {
		throw CLI_ERROR.withDetail(
			[
				Strings.errorConfigProblems(path),
				...problems.map((problem) => `  ${problem}`),
			].join('\n'),
		);
	}

	return config;
}

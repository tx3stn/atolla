import { DEFAULT_LANGUAGE, type LanguageCode } from 'atolla_core/src/Language';
import { applyLanguage } from 'atolla_core/src/Localization';
import { LOG_LEVELS, type LogLevel } from 'atolla_core/src/services/Logger';
import { isErrorConst } from 'atolla_core/src/utils/Errors';
import { version } from 'atolla_core/src/version';
import {
	atollaAudioClear,
	atollaAudioClearNext,
	atollaAudioConfigure,
	atollaAudioConfigureNext,
	atollaAudioConsumeEvent,
	atollaAudioCurrentTrackId,
	atollaAudioDevices,
	atollaAudioJoinSource,
	atollaAudioPositionMs,
	atollaAudioProvideClock,
	atollaAudioReceiving,
	atollaAudioSeekToMs,
	atollaAudioServeStream,
	atollaAudioSetPlaying,
	atollaAudioStart,
} from 'atolla_headless/src/AudioNative';
import {
	atollaHttpDisableCoreDumps,
	atollaHttpLocalAddress,
	atollaHttpPortInUse,
	atollaHttpPrepareDataDir,
	atollaHttpRespond,
	atollaHttpSetAllowedNetworks,
	atollaHttpSetControllersPath,
	atollaHttpSetFetchList,
	atollaHttpSetHandler,
	atollaHttpSetHelloBody,
	atollaHttpSetLogColour,
	atollaHttpSetLogLevel,
	atollaHttpSetMedia,
	atollaHttpSetPairingCodePath,
	atollaHttpStart,
	atollaHttpStop,
} from 'atolla_headless/src/HttpNative';
import { atollaRandomBytes } from 'atolla_headless/src/RandomNative';
import Strings from 'atolla_headless/src/Strings';
import {
	atollaUpdateExecutablePath,
	atollaUpdateInstall,
	atollaUpdatePlatform,
} from 'atolla_headless/src/UpdateNative';
import { fs } from 'file_system/src/FileSystem';
import { beginKeepAlive, endKeepAlive } from 'valdi_core/src/utils/KeepAliveCallback';
import { HTTPClient } from 'valdi_http/src/HTTPClient';
import type { AudioDevices, AudioEngine } from './audio/Engine';
import { AllCmds } from './commands/All';
import { parseArguments } from './commands/Arguments';
import type { Cmd, Runnable } from './commands/Command';
import { USAGE_ERROR } from './commands/Errors';
import {
	FLAG_CONFIG,
	FLAG_HELP,
	FLAG_LOG_LEVEL,
	FLAG_NO_COLOR,
	FLAG_SYSTEM,
	FLAG_VERSION,
	RootFlags,
} from './commands/Flags';
import { commandHelp, help } from './commands/Help';
import type { HttpServer } from './Http';
import type { MakeHttpClient } from './media-server/Transports';
import { chooseConfig, type Paths, systemPaths, userPaths } from './Paths';
import { type ConfigStore, DEFAULT_LOG_LEVEL, makeConfigStore, readLogLevel } from './PlayerConfig';
import type { PortInUse } from './PortCheck';
import { makeTerminal, stdout, type Terminal } from './terminal/Terminal';
import type { Updater } from './Update';

// Importing valdi_standalone/src/ValdiStandalone pulls the whole renderer into the program, and
// valdi_core/src/utils/Buffer.ts does not typecheck under TypeScript 7, so declare the two members
// of the global this CLI actually uses.
declare const valdiStandalone: {
	arguments: Array<string>;
	exit(code: number): void;
};
declare const process: {
	env: Record<string, string | undefined>;
};

const audioDevices: AudioDevices = () =>
	atollaAudioDevices()
		.split('\n')
		.filter((name) => name !== '');

const audio: AudioEngine = {
	clear: atollaAudioClear,
	clearNext: atollaAudioClearNext,
	configure: atollaAudioConfigure,
	configureNext: atollaAudioConfigureNext,
	consumeEvent: atollaAudioConsumeEvent,
	currentTrackId: atollaAudioCurrentTrackId,
	joinSource: atollaAudioJoinSource,
	positionMs: atollaAudioPositionMs,
	provideClock: atollaAudioProvideClock,
	receiving: atollaAudioReceiving,
	seekToMs: atollaAudioSeekToMs,
	serveStream: atollaAudioServeStream,
	setPlaying: atollaAudioSetPlaying,
	start: atollaAudioStart,
};

// The run command would be the obvious home, but valdi_http ships HTTPTypes and NativeHTTPClient as
// declarations only, so a module that imports HTTPClient cannot be loaded by a bun test.
const makeHttpClient: MakeHttpClient = (baseUrl) => new HTTPClient(baseUrl);

const httpServer: HttpServer = {
	localAddress: atollaHttpLocalAddress,
	respond: atollaHttpRespond,
	setAllowedNetworks: (networks) => atollaHttpSetAllowedNetworks(JSON.stringify(networks)),
	setControllersPath: atollaHttpSetControllersPath,
	setFetchList: atollaHttpSetFetchList,
	setHandler: atollaHttpSetHandler,
	setHelloBody: atollaHttpSetHelloBody,
	setLogLevel: (level) => atollaHttpSetLogLevel(LOG_LEVELS.indexOf(level)),
	setMedia: atollaHttpSetMedia,
	setPairingCodePath: atollaHttpSetPairingCodePath,
	start: atollaHttpStart,
	stop: atollaHttpStop,
};

const portInUse: PortInUse = (host, port, protocol) =>
	atollaHttpPortInUse(host, port, protocol === 'udp');

const update: Updater = {
	executablePath: atollaUpdateExecutablePath,
	install: atollaUpdateInstall,
	platform: atollaUpdatePlatform,
};

interface Invocation {
	colour: boolean;
	command: string | undefined;
	commandArgs: Array<string>;
	configFlag: string | undefined;
	// unvalidated: --config decides which file supplies the language the error is reported in
	logLevel: string | undefined;
}

const CmdRoot: Runnable = {
	flags: RootFlags,
	run: async ({ args, terminal }) => {
		if (args.flag(FLAG_VERSION)) {
			terminal.write(`${version}`);
			return 0;
		}

		return help(terminal);
	},
};

// unlike the app, the CLI overrides even for the default: without it the resolver falls through to
// the system locale, which would reintroduce the detection the config file replaces
function configuredLanguage(config: ConfigStore): LanguageCode {
	try {
		return config.read()?.language ?? DEFAULT_LANGUAGE;
	} catch {
		return DEFAULT_LANGUAGE;
	}
}

function configuredLogLevel(config: ConfigStore): LogLevel {
	try {
		return config.read()?.logLevel ?? DEFAULT_LOG_LEVEL;
	} catch {
		return DEFAULT_LOG_LEVEL;
	}
}

function fail(terminal: Terminal, command: string | undefined, message: string): number {
	terminal.write(prefixed(command, message));
	terminal.write('');
	help(terminal);
	return 1;
}

function setLanguage(language: LanguageCode): void {
	applyLanguage(language, Strings);
}

function prefixed(command: string | undefined, message: string): string {
	return command === undefined ? `atolla: ${message}` : `atolla ${command}: ${message}`;
}

function report(terminal: Terminal, command: string | undefined, error: unknown): number {
	if (isErrorConst(error)) {
		if (error.err === USAGE_ERROR.err) {
			return fail(terminal, command, error.detail);
		}

		terminal.write(prefixed(command, error.detail));
		return 1;
	}

	terminal.write(prefixed(command, error instanceof Error ? error.message : String(error)));
	return 1;
}

async function runCommand(
	terminal: Terminal,
	config: ConfigStore,
	paths: Paths,
	command: string,
	commandArgs: Array<string>,
	logLevel: LogLevel,
): Promise<number> {
	const cmd: Cmd | undefined = (AllCmds as Record<string, Cmd>)[command];

	if (cmd === undefined) {
		return fail(terminal, command, Strings.unknownCommand());
	}

	if (commandArgs.includes(FLAG_HELP)) {
		return commandHelp(terminal, command, cmd);
	}

	return cmd.run({
		args: parseArguments(commandArgs, cmd.flags),
		audio,
		audioDevices,
		config,
		disableCoreDumps: atollaHttpDisableCoreDumps,
		files: fs,
		httpServer,
		logLevel,
		makeHttpClient,
		paths,
		portInUse,
		prepareDataDir: atollaHttpPrepareDataDir,
		randomBytes: atollaRandomBytes,
		setLanguage,
		terminal,
		update,
		version,
	});
}

// --config, --log-level and --no-color are consumed here rather than declared per command, because
// they apply to the whole invocation: the config file supplies the language every other message is
// rendered in
function parseInvocation(argv: Array<string>): Invocation {
	const rest: Array<string> = [];
	let colour = true;
	let configFlag: string | undefined;
	let logLevel: string | undefined;

	for (let index = 0; index < argv.length; index++) {
		const arg = argv[index];

		if (arg === FLAG_NO_COLOR) {
			colour = false;
			continue;
		}

		if (arg === FLAG_CONFIG) {
			index++;
			if (index >= argv.length) {
				throw USAGE_ERROR.withDetail(Strings.errorMissingValue(FLAG_CONFIG));
			}
			configFlag = argv[index];
			continue;
		}

		if (arg === FLAG_LOG_LEVEL) {
			index++;
			if (index >= argv.length) {
				throw USAGE_ERROR.withDetail(Strings.errorMissingValue(FLAG_LOG_LEVEL));
			}
			logLevel = argv[index];
			continue;
		}

		rest.push(arg);
	}

	const named = rest.length > 0 && !rest[0].startsWith('--');

	return {
		colour,
		command: named ? rest[0] : undefined,
		commandArgs: named ? rest.slice(1) : rest,
		configFlag,
		logLevel,
	};
}

function main(): void {
	const argv = valdiStandalone.arguments.slice(1);
	const colour = !argv.includes(FLAG_NO_COLOR);
	const terminal = makeTerminal(stdout, colour);
	atollaHttpSetLogColour(colour);

	applyLanguage(DEFAULT_LANGUAGE, Strings);

	let command: string | undefined;

	const dispatch = async (): Promise<number> => {
		const invocation = parseInvocation(argv);
		command = invocation.command;

		const platform = atollaUpdatePlatform();
		const choice = chooseConfig({
			command,
			configFlag: invocation.configFlag,
			exists: (path) => fs.existsSync(path),
			system: systemPaths(platform),
			systemFlag: command === 'init' && invocation.commandArgs.includes(FLAG_SYSTEM),
			user: userPaths(platform, (name) => process.env[name]),
		});

		const config = makeConfigStore(fs, choice.configPath, choice.searched);
		applyLanguage(configuredLanguage(config), Strings);

		// validated after the language is applied, so a bad level is reported in the operator's language
		const logLevel =
			invocation.logLevel === undefined
				? configuredLogLevel(config)
				: readLogLevel(invocation.logLevel);

		return command === undefined
			? CmdRoot.run({
					args: parseArguments(invocation.commandArgs, CmdRoot.flags),
					audio,
					audioDevices,
					config,
					disableCoreDumps: atollaHttpDisableCoreDumps,
					files: fs,
					httpServer,
					logLevel,
					makeHttpClient,
					paths: choice.paths,
					portInUse,
					prepareDataDir: atollaHttpPrepareDataDir,
					randomBytes: atollaRandomBytes,
					setLanguage,
					terminal,
					update,
					version,
				})
			: runCommand(terminal, config, choice.paths, command, invocation.commandArgs, logLevel);
	};

	const keepAlive = beginKeepAlive();
	dispatch().then(
		(exitCode) => {
			endKeepAlive(keepAlive);
			valdiStandalone.exit(exitCode);
		},
		(error) => {
			endKeepAlive(keepAlive);
			valdiStandalone.exit(report(terminal, command, error));
		},
	);
}

main();

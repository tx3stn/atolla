import Strings from 'atolla_headless/src/Strings';
import {
	DEFAULT_ALLOWED_NETWORKS,
	DEFAULT_AUDIO_DEVICE,
	DEFAULT_AUDIO_PORT,
	DEFAULT_BIND_ADDRESS,
	DEFAULT_CLOCK_PORT,
	DEFAULT_LOG_LEVEL,
	DEFAULT_MEDIA_CACHE_GB,
	DEFAULT_PORT,
	DEFAULT_STREAM_LATENCY_MS,
	readLanguage,
} from '../PlayerConfig';
import type { Cmd, CommandContext } from './Command';
import { CLI_ERROR, USAGE_ERROR } from './Errors';
import { FLAG_LANGUAGE, FLAG_NAME, FLAG_SYSTEM } from './Flags';

export const CmdInit = {
	flags: {
		[FLAG_LANGUAGE]: {
			describe: Strings.flagLanguage,
			kind: 'value',
		},
		[FLAG_NAME]: {
			describe: Strings.flagName,
			kind: 'value',
		},
		[FLAG_SYSTEM]: {
			describe: Strings.flagSystem,
			kind: 'boolean',
		},
	},
	helpTextLong: Strings.initHelpLong,
	helpTextShort: Strings.initHelpShort,
	run: async ({ args, config, paths, setLanguage, terminal }: CommandContext): Promise<number> => {
		const name = args.value(FLAG_NAME);
		if (name === undefined || name === '') {
			throw USAGE_ERROR.withDetail(Strings.errorFlagRequired(FLAG_NAME));
		}

		if (config.read() !== undefined) {
			throw CLI_ERROR.withDetail(Strings.errorConfigExists(config.path));
		}

		const written = {
			allowedNetworks: DEFAULT_ALLOWED_NETWORKS,
			audioDevice: DEFAULT_AUDIO_DEVICE,
			audioPort: DEFAULT_AUDIO_PORT,
			bindAddress: DEFAULT_BIND_ADDRESS,
			clockPort: DEFAULT_CLOCK_PORT,
			dataDir: paths.dataDir,
			language: readLanguage(args.value(FLAG_LANGUAGE)),
			logLevel: DEFAULT_LOG_LEVEL,
			mediaCacheDir: paths.mediaCacheDir,
			mediaCacheGb: DEFAULT_MEDIA_CACHE_GB,
			name,
			port: DEFAULT_PORT,
			streamLatencyMs: DEFAULT_STREAM_LATENCY_MS,
		};

		// the language the operator just chose, so this invocation's own output honours it; without
		// this the confirmation is English because main resolved the language before the file existed
		setLanguage(written.language);
		config.write(written);
		terminal.write(`${terminal.dim(Strings.configCreated())} ${config.path}`);

		return 0;
	},
} satisfies Cmd;

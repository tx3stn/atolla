import { version } from 'atolla_core/src/version';
import Strings from 'atolla_headless/src/Strings';
import { controlUrl, type LocalAddress } from '../ControlUrl';
import { filterLogWriter, startDaemon } from '../Daemon';
import { refuseOpenDataDir } from '../DataDir';
import { makeFileKeyValueStore } from '../FileKeyValueStore';
import { type PairedController, readControllers } from '../Pairing';
import { missingConfigError, type PlayerConfig, pairingDir, stateDir } from '../PlayerConfig';
import { loadPlayerIdentity, type PlayerIdentity } from '../PlayerIdentity';
import type { PortInUse } from '../PortCheck';
import { beside, fields } from '../terminal/Layout';
import { colourLogEntry } from '../terminal/LogEntry';
import { LOGO_WIDTH, logoLines } from '../terminal/Logo';
import type { Terminal } from '../terminal/Terminal';
import type { Cmd, CommandContext } from './Command';
import { CLI_ERROR } from './Errors';

export const CmdRun = {
	flags: {},
	helpTextLong: Strings.runHelpLong,
	helpTextShort: Strings.runHelpShort,
	run: async ({
		audio,
		config,
		disableCoreDumps,
		files,
		httpServer,
		logLevel,
		makeHttpClient,
		portInUse,
		prepareDataDir,
		randomBytes,
		terminal,
	}: CommandContext): Promise<number> => {
		disableCoreDumps();

		const current = config.read();
		if (current === undefined) {
			throw missingConfigError(config);
		}

		refuseOpenDataDir(prepareDataDir, current.dataDir);

		refuseTakenPorts(portInUse, current);

		const identity = await loadPlayerIdentity(
			makeFileKeyValueStore(files, stateDir(current)),
			randomBytes,
			current.name,
		);
		const controllers = await readControllers(makeFileKeyValueStore(files, pairingDir(current)));

		banner(terminal, current, identity, controllers, httpServer.localAddress);

		return startDaemon({
			audio,
			config: current,
			files,
			httpServer,
			identity,
			log: filterLogWriter(logLevel, (level, entry) =>
				terminal.write(colourLogEntry(terminal, level, entry)),
			),
			logLevel,
			makeHttpClient,
			now: Date.now,
		});
	},
} satisfies Cmd;

function banner(
	terminal: Terminal,
	config: PlayerConfig,
	identity: PlayerIdentity,
	controllers: Array<PairedController>,
	localAddress: LocalAddress,
): void {
	terminal.write('');

	const summary = [
		'',
		'',
		terminal.dim(`atolla ${version}`),
		'',
		...fields(terminal, [
			{
				label: Strings.fieldName(),
				value: config.name,
			},
			{
				label: Strings.fieldPlayerId(),
				value: identity.id,
			},
			{
				label: Strings.fieldControl(),
				value: controlUrl(config.bindAddress, config.port, localAddress),
			},
			{
				label: Strings.fieldAudioDevice(),
				value: config.audioDevice,
			},
			{
				label: Strings.fieldControllers(),
				value: `${controllers.length}`,
			},
			{
				label: Strings.fieldState(),
				value: Strings.stateIdle(),
			},
		]),
	];

	for (const line of beside(logoLines(terminal), LOGO_WIDTH, summary)) {
		terminal.write(line);
	}

	terminal.write('');
}

function refuseTakenPorts(portInUse: PortInUse, config: PlayerConfig): void {
	const ports = [
		{
			field: 'port',
			port: config.port,
			protocol: 'tcp',
		},
		{
			field: 'audioPort',
			port: config.audioPort,
			protocol: 'tcp',
		},
		{
			field: 'clockPort',
			port: config.clockPort,
			protocol: 'udp',
		},
	] as const;

	for (const { field, port, protocol } of ports) {
		if (portInUse(config.bindAddress, port, protocol)) {
			throw CLI_ERROR.withDetail(Strings.errorPortInUse(field, `${port}`));
		}
	}
}

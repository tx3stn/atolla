import Strings from 'atolla_headless/src/Strings';
import { controlUrl } from '../ControlUrl';
import { refuseOpenDataDir } from '../DataDir';
import { makeFileKeyValueStore } from '../FileKeyValueStore';
import {
	forgetController,
	formatCode,
	openPairing,
	type PairedController,
	readControllers,
	resetPairing,
} from '../Pairing';
import { missingConfigError, pairingDir } from '../PlayerConfig';
import type { Terminal } from '../terminal/Terminal';
import type { Cmd, CommandContext } from './Command';
import { CLI_ERROR, USAGE_ERROR } from './Errors';
import { FLAG_FORGET, FLAG_RESET } from './Flags';

export const CmdPair = {
	flags: {
		[FLAG_FORGET]: {
			describe: Strings.flagPairForget,
			kind: 'value',
		},
		[FLAG_RESET]: {
			describe: Strings.flagPairReset,
			kind: 'boolean',
		},
	},
	helpTextLong: Strings.pairHelpLong,
	helpTextShort: Strings.pairHelpShort,
	run: async ({
		args,
		config,
		files,
		httpServer,
		prepareDataDir,
		randomBytes,
		terminal,
	}: CommandContext): Promise<number> => {
		const current = config.read();
		if (current === undefined) {
			throw missingConfigError(config);
		}

		refuseOpenDataDir(prepareDataDir, current.dataDir);

		const pairingStore = makeFileKeyValueStore(files, pairingDir(current));
		const reset = args.flag(FLAG_RESET);
		const forget = reset ? undefined : args.value(FLAG_FORGET);
		if (forget === '') {
			throw USAGE_ERROR.withDetail(Strings.errorMissingValue(FLAG_FORGET));
		}

		const unreadable = (): never => {
			throw CLI_ERROR.withDetail(Strings.errorPairingUnreadable());
		};

		if (forget) {
			const forgotten = await forgetController(pairingStore, forget).catch(unreadable);
			if (forgotten === undefined) {
				throw CLI_ERROR.withDetail(Strings.errorUnknownController(forget));
			}

			terminal.write(terminal.warning(Strings.pairingForgot(forgotten.controllerName)));
			writeControllers(terminal, await readControllers(pairingStore));

			return 0;
		}

		const code = await (reset
			? resetPairing(pairingStore, randomBytes)
			: openPairing(pairingStore, randomBytes)
		).catch(unreadable);

		if (reset) {
			terminal.write(terminal.warning(Strings.pairingReset()));
			terminal.write('');
		}

		terminal.write(terminal.dim(Strings.pairingInstructions()));
		terminal.write(
			` url: ${controlUrl(current.bindAddress, current.port, httpServer.localAddress)}`,
		);
		terminal.write(`code: ${formatCode(code)}`);
		terminal.write(terminal.dim(Strings.pairingExpires()));

		writeControllers(terminal, await readControllers(pairingStore));

		return 0;
	},
} satisfies Cmd;

function writeControllers(terminal: Terminal, controllers: Array<PairedController>): void {
	terminal.write('');

	if (controllers.length === 0) {
		terminal.write(terminal.dim(Strings.pairingNoControllers()));
		return;
	}

	terminal.write(terminal.dim(Strings.pairingControllers()));

	const width = Math.max(...controllers.map((controller) => controller.controllerName.length));
	for (const controller of controllers) {
		const pairedAt = new Date(controller.pairedAt).toISOString();
		terminal.write(
			`  ${controller.controllerName.padEnd(width)}  ${pairedAt}  ${controller.controllerId}`,
		);
	}
}

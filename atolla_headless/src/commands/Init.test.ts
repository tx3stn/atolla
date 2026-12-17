import { describe, expect, it } from 'bun:test';
import { isErrorConst } from 'atolla_core/src/utils/Errors';
import Strings from 'atolla_headless/src/Strings';
import type { Paths } from '../Paths';
import type { PlayerConfig } from '../PlayerConfig';
import { makeTerminal } from '../terminal/Terminal';
import { parseArguments } from './Arguments';
import type { CommandContext } from './Command';
import { USAGE_ERROR } from './Errors';
import { CmdInit } from './Init';

const PATHS: Paths = {
	configPath: '/srv/atolla/player.json',
	dataDir: '/srv/atolla/data',
	mediaCacheDir: '/srv/atolla-cache',
};

async function init(argv: Array<string>): Promise<Array<PlayerConfig>> {
	const written: Array<PlayerConfig> = [];

	await CmdInit.run({
		args: parseArguments(argv, CmdInit.flags),
		config: {
			path: PATHS.configPath,
			read: () => undefined,
			write: (config: PlayerConfig) => {
				written.push(config);
			},
		},
		paths: PATHS,
		setLanguage: () => {},
		terminal: makeTerminal(() => {}, false),
	} as unknown as CommandContext);

	return written;
}

describe('CmdInit', () => {
	it('writes the data and cache directories of the install it was given', async () => {
		const [written] = await init([
			'--name',
			'Kitchen',
		]);

		expect(written.dataDir).toBe(PATHS.dataDir);
		expect(written.mediaCacheDir).toBe(PATHS.mediaCacheDir);
		expect(written.name).toBe('Kitchen');
	});

	it('refuses to write a config without a name', async () => {
		for (const argv of [
			[],
			[
				'--name',
				'',
			],
		]) {
			try {
				await init(argv);
			} catch (error) {
				expect(isErrorConst(error) && error.err === USAGE_ERROR.err).toBe(true);
				expect(isErrorConst(error) && error.detail).toBe(Strings.errorFlagRequired('--name'));
				continue;
			}

			throw new Error(`expected init ${argv.join(' ')} to be refused`);
		}
	});
});

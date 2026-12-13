import Strings from 'atolla_headless/src/Strings';
import { CLI_ERROR } from './commands/Errors';

export const DATA_DIR_RESULT = {
	failed: 2,
	open: 1,
	private: 0,
} as const;

export type PrepareDataDir = (path: string) => number;

export function refuseOpenDataDir(prepareDataDir: PrepareDataDir, path: string): void {
	if (prepareDataDir(path) === DATA_DIR_RESULT.open) {
		throw CLI_ERROR.withDetail(Strings.errorDataDirOpen(path));
	}
}

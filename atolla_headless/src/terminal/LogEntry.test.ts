import { describe, expect, it } from 'bun:test';
import { colourLogEntry } from './LogEntry';
import { makeTerminal } from './Terminal';

const ENTRY = '1970-01-01T00:00:00.000Z [WARN] [server] x';

describe('colourLogEntry', () => {
	it('dims the timestamp and colours the level', () => {
		expect(
			colourLogEntry(
				makeTerminal(() => {}, true),
				'warn',
				ENTRY,
			),
		).toBe('\x1b[2m1970-01-01T00:00:00.000Z\x1b[0m \x1b[38;2;245;166;35m[WARN]\x1b[0m [server] x');
	});

	it('leaves the entry as it is without colour', () => {
		expect(
			colourLogEntry(
				makeTerminal(() => {}, false),
				'warn',
				ENTRY,
			),
		).toBe(ENTRY);
	});
});

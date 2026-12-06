import type { LogLevel } from 'atolla_core/src/services/Logger';
import type { Terminal } from './Terminal';

const ERROR = '#F75851';
const INFO = '#00BFA0';
const TIMESTAMP_LENGTH = new Date(0).toISOString().length;

export function colourLogEntry(terminal: Terminal, level: LogLevel, entry: string): string {
	const timestamp = entry.slice(0, TIMESTAMP_LENGTH);
	const tag = `[${level.toUpperCase()}]`;
	const rest = entry.slice(TIMESTAMP_LENGTH + 1 + tag.length);

	return `${terminal.dim(timestamp)} ${paintLevel(terminal, level, tag)}${rest}`;
}

function paintLevel(terminal: Terminal, level: LogLevel, tag: string): string {
	switch (level) {
		case 'debug':
			return terminal.dim(tag);
		case 'info':
			return terminal.colour(tag, INFO);
		case 'warn':
			return terminal.warning(tag);
		case 'error':
			return terminal.colour(tag, ERROR);
	}
}

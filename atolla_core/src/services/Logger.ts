import { redactSensitiveUrlParams } from '../utils/RedactUrl';

// ordered by severity, so the index doubles as the ranking a level filter compares on
export const LOG_LEVELS = [
	'debug',
	'info',
	'warn',
	'error',
] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

// a namespaced logger. the namespace is bound once via getLogger(), so call sites pass only the
// message and optional data (e.g. `log.info('rendered', { count })`).
export interface Log {
	debug(message: string, data?: unknown): void;
	error(message: string, data?: unknown): void;
	info(message: string, data?: unknown): void;
	warn(message: string, data?: unknown): void;
}

export interface LoggerNativeFns {
	clearLog(): void;
	shareLog(): void;
	writeLog(entry: string): void;
}

export type LogWriter = (level: LogLevel, entry: string) => void;

export const consoleLogWriter: LogWriter = (level, entry) => {
	if (level === 'error') {
		console.error(entry);
	} else if (level === 'warn') {
		console.warn(entry);
	} else {
		console.log(entry);
	}
};

// the app-global control surface: bind the native sink, toggle diagnostic logging, and export/share
// the log file. logging itself goes through getLogger(); this is only used by App bootstrap and
// SettingsView.
export interface LoggerControl {
	clearLog(): void;
	isEnabled(): boolean;
	register(fns: LoggerNativeFns): void;
	setEnabled(enabled: boolean): void;
	setWriter(writer: LogWriter): void;
	shareLog(): void;
}

class LoggerService {
	private enabled = false;
	private fns: LoggerNativeFns | null = null;
	private writer: LogWriter = consoleLogWriter;

	register(fns: LoggerNativeFns): void {
		this.fns = fns;
	}

	setEnabled(enabled: boolean): void {
		this.enabled = enabled;
	}

	setWriter(writer: LogWriter): void {
		this.writer = writer;
	}

	isEnabled(): boolean {
		return this.enabled;
	}

	clearLog(): void {
		try {
			this.fns?.clearLog();
		} catch {
			// best effort
		}
	}

	shareLog(): void {
		try {
			this.fns?.shareLog();
		} catch {
			// best effort
		}
	}

	// every entry always goes to the configured writer; the shareable log file is written only when
	// diagnostic logging is enabled in settings (so logging off leaves nothing persisted). entries
	// are redacted regardless of destination.
	write(level: LogLevel, namespace: string, message: string, data?: unknown): void {
		const suffix = data !== undefined ? ` ${JSON.stringify(data)}` : '';
		const entry = redactSensitiveUrlParams(
			`${new Date().toISOString()} [${level.toUpperCase()}] [${namespace}] ${message}${suffix}`,
		);

		this.writer(level, entry);

		if (this.enabled) {
			try {
				this.fns?.writeLog(entry);
			} catch {
				// best effort
			}
		}
	}
}

const sink = new LoggerService();

export function getLogger(namespace: string): Log {
	return {
		debug: (message, data) => sink.write('debug', namespace, message, data),
		error: (message, data) => sink.write('error', namespace, message, data),
		info: (message, data) => sink.write('info', namespace, message, data),
		warn: (message, data) => sink.write('warn', namespace, message, data),
	};
}

export const Logger: LoggerControl = sink;

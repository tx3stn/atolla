import type { LanguageCode } from 'atolla_core/src/Language';
import type { LogLevel } from 'atolla_core/src/services/Logger';
import type { AudioDevices, AudioEngine } from '../audio/Engine';
import type { PrepareDataDir } from '../DataDir';
import type { StoreFiles } from '../FileKeyValueStore';
import type { HttpServer } from '../Http';
import type { MakeHttpClient } from '../media-server/Transports';
import type { Paths } from '../Paths';
import type { ConfigStore } from '../PlayerConfig';
import type { PortInUse } from '../PortCheck';
import type { RandomBytes } from '../Random';
import type { Terminal } from '../terminal/Terminal';
import type { Updater } from '../Update';
import type { ParsedArguments } from './Arguments';
import type { Flags } from './Flags';

// NOTE: for testability if a command requires something that involves Valdi
// libraries it should be made available via the CommandContext.
export interface CommandContext {
	args: ParsedArguments;
	audio: AudioEngine;
	audioDevices: AudioDevices;
	config: ConfigStore;
	disableCoreDumps: () => void;
	files: StoreFiles;
	httpServer: HttpServer;
	logLevel: LogLevel;
	makeHttpClient: MakeHttpClient;
	paths: Paths;
	portInUse: PortInUse;
	prepareDataDir: PrepareDataDir;
	randomBytes: RandomBytes;
	setLanguage: (language: LanguageCode) => void;
	terminal: Terminal;
	update: Updater;
	version: string;
}

export interface Runnable {
	flags: Flags;
	run: (context: CommandContext) => Promise<number>;
}

export interface Cmd extends Runnable {
	helpTextLong: () => string;
	helpTextShort: () => string;
}

import {
	getLogger,
	LOG_LEVELS,
	Logger,
	type LogLevel,
	type LogWriter,
} from 'atolla_core/src/services/Logger';
import { PlaybackStore } from 'atolla_player/src/stores/Playback';
import type { AudioEngine } from './audio/Engine';
import { makeAudioPlayer, POLL_INTERVAL_MS } from './audio/Player';
import { makeSourceResolver } from './audio/SourceResolver';
import { makeAudioStream } from './audio/Stream';
import { ensureDirectory } from './EnsureDirectory';
import { makeFileKeyValueStore, type StoreFiles } from './FileKeyValueStore';
import { helloBody } from './Hello';
import type { HttpServer } from './Http';
import { makeMediaServerCredentials } from './media-server/Credentials';
import { makeFetchList } from './media-server/FetchList';
import { type MakeHttpClient, makeMediaServerTransports } from './media-server/Transports';
import { CONTROLLERS_KEY, PAIRING_KEY } from './Pairing';
import { mediaCacheBytes, type PlayerConfig, pairingDir, stateDir } from './PlayerConfig';
import type { PlayerIdentity } from './PlayerIdentity';
import { attachServer } from './Server';
import { makeAssignment } from './state/Assignment';
import { makePlayerDriver } from './state/PlayerDriver';
import { makeQueueOwner } from './state/QueueOwner';
import { makeStateVersion, playbackSignature } from './state/Version';

export interface DaemonDeps {
	audio: AudioEngine;
	config: PlayerConfig;
	files: StoreFiles;
	httpServer: HttpServer;
	identity: PlayerIdentity;
	log: LogWriter;
	logLevel: LogLevel;
	makeHttpClient: MakeHttpClient;
	now: () => number;
}

export function filterLogWriter(minimum: LogLevel, write: LogWriter): LogWriter {
	const floor = LOG_LEVELS.indexOf(minimum);

	return (level, entry) => {
		if (LOG_LEVELS.indexOf(level) >= floor) {
			write(level, entry);
		}
	};
}

export async function startDaemon(deps: DaemonDeps): Promise<number> {
	Logger.setWriter(deps.log);

	const log = getLogger('daemon');
	log.debug('started', {
		dataDir: deps.config.dataDir,
		name: deps.config.name,
	});

	const pairingStore = makeFileKeyValueStore(deps.files, pairingDir(deps.config));
	const state = stateDir(deps.config);
	const playback = new PlaybackStore();
	const version = makeStateVersion();
	const assignment = makeAssignment(version);
	const credentials = makeMediaServerCredentials(version);
	const driver = makePlayerDriver(version);
	const queueOwner = makeQueueOwner(makeFileKeyValueStore(deps.files, state));
	const transports = makeMediaServerTransports({
		credentials,
		identity: deps.identity,
		makeHttpClient: deps.makeHttpClient,
	});

	const audioPlayer = makeAudioPlayer({
		audio: deps.audio,
		playback,
		resolveSource: makeSourceResolver({
			config: deps.config,
			files: deps.files,
			queueOwner,
			transports,
		}),
	});

	const stream = makeAudioStream({
		audio: deps.audio,
		version,
	});

	deps.httpServer.setAllowedNetworks(deps.config.allowedNetworks);

	if (deps.audio.start(deps.config.audioDevice, deps.config.streamLatencyMs)) {
		audioPlayer.start();
		// A queue restored before its owner's credential arrives is holding its track, and the push is
		// the only thing that can tell it to look again.
		credentials.subscribe(audioPlayer.refresh);
		setInterval(audioPlayer.tick, POLL_INTERVAL_MS);
		log.info('audio ready', {
			device: deps.config.audioDevice,
		});

		if (deps.audio.provideClock(deps.config.bindAddress, deps.config.clockPort)) {
			log.info('serving the clock', {
				port: deps.config.clockPort,
			});
		} else {
			log.warn('clock unavailable', {
				port: deps.config.clockPort,
			});
		}

		setInterval(stream.tick, POLL_INTERVAL_MS);
		if (stream.serve(deps.config.bindAddress, deps.config.audioPort)) {
			log.info('streaming audio', {
				port: deps.config.audioPort,
			});
		} else {
			log.warn('audio stream unavailable', {
				port: deps.config.audioPort,
			});
		}
	} else {
		log.warn('audio unavailable', {
			device: deps.config.audioDevice,
		});
	}

	let mirrored = playbackSignature(playback);

	playback.subscribe(() => {
		const next = playbackSignature(playback);
		if (next === mirrored) {
			return;
		}

		mirrored = next;
		version.bump();
	});

	// A command waits on the restore rather than the restore delaying the server. It is started on
	// a later turn than this one because `setPersistence` reads synchronously before it yields, so
	// starting it here would put a large queue's read ahead of the listen below.
	const restored = Promise.resolve().then(async () => {
		// Before the queue, which notifies as it lands. The resolver picks a credential by owner, so
		// the restored track would otherwise bind as though the queue belonged to nobody.
		await queueOwner.load();
		await playback.setPersistence({
			progress: makeFileKeyValueStore(deps.files, state),
			queue: makeFileKeyValueStore(deps.files, state),
		});

		log.info('queue restored', {
			owner: queueOwner.get(),
			trackIndex: playback.trackIndex,
			tracks: playback.tracks.length,
		});
	});

	// Before the queue is restored, so a bad port fails fast and the server answers while a large
	// queue is still being read.
	deps.httpServer.setLogLevel(deps.logLevel);
	deps.httpServer.setHelloBody(helloBody(deps.identity, stream.served()));
	deps.httpServer.setControllersPath(pairingStore.pathFor(CONTROLLERS_KEY));
	deps.httpServer.setPairingCodePath(pairingStore.pathFor(PAIRING_KEY));
	ensureDirectory(deps.files, deps.config.mediaCacheDir);
	deps.httpServer.setMedia(deps.config.mediaCacheDir, mediaCacheBytes(deps.config));

	const fetchList = makeFetchList({
		currentTrackId: () => playback.track?.id ?? null,
		queueOwner,
		setFetchList: deps.httpServer.setFetchList,
		transports,
	});
	credentials.subscribe(fetchList.rebuild);
	playback.subscribe(fetchList.rebuild);

	attachServer(deps.httpServer, {
		command: {
			assignment,
			playback,
			queueOwner,
			restored,
			stream,
			version,
		},
		driver: {
			driver,
		},
		media: {
			fetchList,
		},
		mediaServer: {
			credentials,
			transports,
			version,
		},
		pairConfirm: {
			pairingStore,
		},
		state: {
			assignment,
			credentials,
			driver,
			identity: deps.identity,
			now: deps.now,
			playback,
			queueOwner,
			restored,
			stream,
			version,
		},
	});
	log.info('listening', {
		host: deps.config.bindAddress,
		port: deps.httpServer.start(deps.config.bindAddress, deps.config.port),
	});

	await restored;

	return new Promise<number>(() => {});
}

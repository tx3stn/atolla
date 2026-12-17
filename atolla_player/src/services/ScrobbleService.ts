import type { MusicBrainzIds } from 'atolla_core/src/models/Track';
import { getLogger } from 'atolla_core/src/services/Logger';
import { TransportErrors } from 'atolla_core/src/transports/Errors';

export interface PlayDetails {
	albumArtistIds?: Array<string>;
	albumId?: string;
	albumName?: string;
	artistIds?: Array<string>;
	artistNames?: Array<string>;
	durationSeconds: number;
	genres?: Array<string>;
	musicBrainz?: MusicBrainzIds;
	playlistId?: string;
	serverId: string;
	trackId: string;
	trackName: string;
}

export interface PendingScrobble {
	details?: PlayDetails;
	line: string;
	playedAtMs: number;
	playedMs: number;
	trackId: string;
}

// the durable pending-scrobble queue owned by the native audio engine (survives backgrounding and
// process death). injected so the service stays unit-testable with a fake queue.
export interface NativeScrobbleQueue {
	ack(line: string): void;
	read(): Array<PendingScrobble>;
}

export interface ScrobbleServiceOptions {
	deliverScrobble: (trackId: string, playedAtIso: string) => Promise<void>;
	maxAgeMs?: number;
	now?: () => number;
	queue: NativeScrobbleQueue;
	reportPlay: (trackId: string, startedAtIso: string, playDurationSeconds: number) => Promise<void>;
	submitListen: (entry: PendingScrobble) => Promise<void>;
}

const defaultMaxAgeMs = 30 * 24 * 60 * 60 * 1000;
const maxConsecutiveFailures = 3;

const log = getLogger('scrobble');

// delivery pump for the native scrobble queue. detection + durability live natively (the engine
// decides a track is played and persists it to disk); JS only reads the pending queue, delivers
// each entry to the server via the active transport, and acks it. offline deliveries fail and stay
// queued for the next sync.
export class ScrobbleService {
	private readonly deliverScrobble: (trackId: string, playedAtIso: string) => Promise<void>;
	private readonly queue: NativeScrobbleQueue;
	private readonly maxAgeMs: number;
	private readonly now: () => number;
	private readonly reportPlay: (
		trackId: string,
		startedAtIso: string,
		playDurationSeconds: number,
	) => Promise<void>;
	private readonly submitListen: (entry: PendingScrobble) => Promise<void>;
	private drainInFlight: Promise<void> | null = null;

	constructor(options: ScrobbleServiceOptions) {
		this.deliverScrobble = options.deliverScrobble;
		this.queue = options.queue;
		this.maxAgeMs = options.maxAgeMs ?? defaultMaxAgeMs;
		this.now = options.now ?? Date.now;
		this.reportPlay = options.reportPlay;
		this.submitListen = options.submitListen;
	}

	getPendingCount(): number {
		return this.readPending().length;
	}

	// deliver everything pending, oldest first. delivered scrobbles are acked, as are ones whose track
	// no longer exists on the server; any other failure leaves the scrobble queued. overlapping
	// triggers (playback tick, reconnect, app ready) share the running drain, so nothing is delivered
	// twice and every caller waits for it to finish.
	syncFromNative(): Promise<void> {
		if (!this.drainInFlight) {
			this.drainInFlight = this.drain().finally(() => {
				this.drainInFlight = null;
			});
		}
		return this.drainInFlight;
	}

	private async drain(): Promise<void> {
		const nowMs = this.now();
		let consecutiveFailures = 0;
		for (const entry of this.readPending()) {
			if (entry.playedAtMs + this.maxAgeMs <= nowMs) {
				this.ack(entry);
				continue;
			}

			const startedAtIso = new Date(entry.playedAtMs - entry.playedMs).toISOString();
			const playedAtIso = new Date(entry.playedAtMs).toISOString();
			try {
				await this.reportPlay(entry.trackId, startedAtIso, Math.round(entry.playedMs / 1000));
				await this.submitListen(entry);
				await this.deliverScrobble(entry.trackId, playedAtIso);
			} catch (error) {
				if (error === TransportErrors.LIVE_NOT_FOUND) {
					log.warn('scrobble dropped, track no longer on the server', {
						playedAtMs: entry.playedAtMs,
						trackId: entry.trackId,
					});
					this.ack(entry);
					continue;
				}
				log.warn('scrobble not delivered, keeping queued', {
					error: error instanceof Error ? error.message : String(error),
					playedAtMs: entry.playedAtMs,
					trackId: entry.trackId,
				});
				consecutiveFailures += 1;
				if (consecutiveFailures >= maxConsecutiveFailures) {
					return;
				}
				continue;
			}

			log.debug('scrobble delivered', {
				playedAtMs: entry.playedAtMs,
				trackId: entry.trackId,
			});
			this.ack(entry);
		}
	}

	private readPending(): Array<PendingScrobble> {
		try {
			return this.queue.read();
		} catch (error) {
			log.warn('failed to read native scrobble queue', {
				error: error instanceof Error ? error.message : String(error),
			});
			return [];
		}
	}

	private ack(entry: PendingScrobble): void {
		try {
			this.queue.ack(entry.line);
		} catch (error) {
			log.warn('failed to ack scrobble', {
				error: error instanceof Error ? error.message : String(error),
				trackId: entry.trackId,
			});
		}
	}
}

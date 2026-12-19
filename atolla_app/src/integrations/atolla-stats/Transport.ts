import type { PendingScrobble } from 'atolla_player/src/services/ScrobbleService';

export interface AtollaStatsTransport {
	submitListen(entry: PendingScrobble): Promise<void>;
}

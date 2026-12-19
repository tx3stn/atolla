import type { PendingScrobble } from 'atolla_player/src/services/ScrobbleService';
import { IntegrationErrors } from '../IntegrationErrors';
import type { AtollaStatsTransport } from './Transport';

export class OfflineAtollaStatsTransport implements AtollaStatsTransport {
	submitListen(_entry: PendingScrobble): Promise<void> {
		return Promise.reject(IntegrationErrors.OFFLINE);
	}
}

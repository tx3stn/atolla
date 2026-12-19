import { IntegrationErrors } from '../IntegrationErrors';
import type { PlaybackReportingTransport } from './Transport';

export class OfflinePlaybackReportingTransport implements PlaybackReportingTransport {
	reportPlay(_trackId: string, _startedAtIso: string, _playDurationSeconds: number): Promise<void> {
		return Promise.reject(IntegrationErrors.OFFLINE);
	}
}

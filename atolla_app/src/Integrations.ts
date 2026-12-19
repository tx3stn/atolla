import type { DownloadService } from 'atolla_player/src/services/DownloadService';
import { PersistentStore } from 'persistence/src/PersistentStore';
import { HTTPClient } from 'valdi_http/src/HTTPClient';

import { AudioMuseClient } from './integrations/audiomuse/Client';
import { AudioMuseConnection } from './integrations/audiomuse/Connection';
import { IntegrationErrors } from './integrations/IntegrationErrors';
import { Integrations } from './integrations/Integrations';
import { PlaybackReportingClient } from './integrations/playback-reporting/Client';
import { PlaybackReportingConnection } from './integrations/playback-reporting/Connection';
import type { SessionManager } from './services/SessionManager';
import { TimedTransport } from './services/TimedTransport';

export function createIntegrations(
	sessionManager: SessionManager,
	downloadService: DownloadService,
) {
	return new Integrations({
		audioMuse: new AudioMuseConnection({
			createClient: (url, token) =>
				new AudioMuseClient(
					new TimedTransport(new HTTPClient(), {
						timedOut: IntegrationErrors.TIMED_OUT,
					}),
					url,
					token,
					() => sessionManager.getSession()?.userId ?? '',
				),
			downloadedTracks: () =>
				downloadService
					.getAllTracks()
					.filter((entry) => entry.complete)
					.map((entry) => entry.track),
			store: new PersistentStore('atolla/integrations/audiomuse/auth', {
				deviceGlobal: true,
				enableEncryption: true,
			}),
		}),

		playbackReporting: new PlaybackReportingConnection({
			createClient: () =>
				new PlaybackReportingClient(
					new TimedTransport(new HTTPClient(), {
						timedOut: IntegrationErrors.TIMED_OUT,
					}),
					sessionManager.getSession()?.serverUrl ?? '',
					sessionManager.getAuthHeader(),
				),
			store: new PersistentStore('atolla/integrations/playback-reporting/connection', {
				deviceGlobal: true,
			}),
		}),
	});
}

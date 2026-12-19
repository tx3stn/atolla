import type { DownloadService } from 'atolla_player/src/services/DownloadService';
import { PersistentStore } from 'persistence/src/PersistentStore';
import { HTTPClient } from 'valdi_http/src/HTTPClient';

import { AtollaStatsClient } from './integrations/atolla-stats/Client';
import { AtollaStatsConnection } from './integrations/atolla-stats/Connection';
import { AudioMuseClient } from './integrations/audiomuse/Client';
import { AudioMuseConnection } from './integrations/audiomuse/Connection';
import { IntegrationErrors } from './integrations/IntegrationErrors';
import { Integrations } from './integrations/Integrations';
import { LidarrClient } from './integrations/lidarr/Client';
import { LidarrConnection } from './integrations/lidarr/Connection';
import { UpcomingService } from './integrations/lidarr/UpcomingService';
import { PlaybackReportingClient } from './integrations/playback-reporting/Client';
import { PlaybackReportingConnection } from './integrations/playback-reporting/Connection';
import type { SessionManager } from './services/SessionManager';
import { TimedTransport } from './services/TimedTransport';
import { type ToastService, ToastTypes } from './services/ToastService';

export function createIntegrations(
	sessionManager: SessionManager,
	downloadService: DownloadService,
	toastService: ToastService,
) {
	return new Integrations({
		atollaStats: new AtollaStatsConnection({
			createClient: (url, token, onUnauthorized) =>
				new AtollaStatsClient(
					new TimedTransport(new HTTPClient(), {
						timedOut: IntegrationErrors.TIMED_OUT,
					}),
					url,
					token,
					onUnauthorized,
				),
			showToast: (message) =>
				toastService.show({
					message,
					variant: ToastTypes.error,
				}),
			store: new PersistentStore('atolla/integrations/atolla-stats/auth', {
				deviceGlobal: true,
				enableEncryption: true,
			}),
		}),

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

		lidarr: new LidarrConnection({
			createClient: (url, apiKey) =>
				new LidarrClient(
					new TimedTransport(new HTTPClient(), {
						timedOut: IntegrationErrors.TIMED_OUT,
					}),
					url,
					apiKey,
				),
			store: new PersistentStore('atolla/integrations/lidarr/auth', {
				deviceGlobal: true,
				enableEncryption: true,
			}),
			upcoming: new UpcomingService(
				new PersistentStore('atolla/integrations/lidarr/upcoming', {
					deviceGlobal: true,
				}),
			),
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

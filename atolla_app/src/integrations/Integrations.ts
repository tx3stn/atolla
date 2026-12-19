import type { AtollaStatsConnection } from './atolla-stats/Connection';
import type { AtollaStatsTransport } from './atolla-stats/Transport';
import type { AudioMuseConnection } from './audiomuse/Connection';
import type { AudioMuseTransport } from './audiomuse/Transport';
import type { LidarrConnection } from './lidarr/Connection';
import type { LidarrTransport } from './lidarr/Transport';
import type { PlaybackReportingConnection } from './playback-reporting/Connection';
import type { PlaybackReportingTransport } from './playback-reporting/Transport';

export interface IntegrationTransports {
	atollaStats: AtollaStatsTransport | null;
	audioMuse: AudioMuseTransport | null;
	lidarr: LidarrTransport | null;
	playbackReporting: PlaybackReportingTransport | null;
}

interface IntegrationsDeps {
	atollaStats: AtollaStatsConnection;
	audioMuse: AudioMuseConnection;
	lidarr: LidarrConnection;
	playbackReporting: PlaybackReportingConnection;
}

export class Integrations {
	readonly atollaStats: AtollaStatsConnection;
	readonly audioMuse: AudioMuseConnection;
	readonly lidarr: LidarrConnection;
	readonly playbackReporting: PlaybackReportingConnection;

	constructor(deps: IntegrationsDeps) {
		this.atollaStats = deps.atollaStats;
		this.audioMuse = deps.audioMuse;
		this.lidarr = deps.lidarr;
		this.playbackReporting = deps.playbackReporting;
	}

	subscribe(listener: () => void): () => void {
		const unsubscribes = [
			this.atollaStats.subscribe(listener),
			this.audioMuse.subscribe(listener),
			this.lidarr.subscribe(listener),
			this.playbackReporting.subscribe(listener),
		];
		return () => {
			for (const unsubscribe of unsubscribes) {
				unsubscribe();
			}
		};
	}

	transports(live: boolean): IntegrationTransports {
		return {
			atollaStats: this.atollaStats.transport(live),
			audioMuse: this.audioMuse.transport(live),
			lidarr: this.lidarr.transport(live),
			playbackReporting: this.playbackReporting.transport(live),
		};
	}
}

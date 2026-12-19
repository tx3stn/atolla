import type { AudioMuseConnection } from './audiomuse/Connection';
import type { AudioMuseTransport } from './audiomuse/Transport';
import type { PlaybackReportingConnection } from './playback-reporting/Connection';
import type { PlaybackReportingTransport } from './playback-reporting/Transport';

export interface IntegrationTransports {
	audioMuse: AudioMuseTransport | null;
	playbackReporting: PlaybackReportingTransport | null;
}

interface IntegrationsDeps {
	audioMuse: AudioMuseConnection;
	playbackReporting: PlaybackReportingConnection;
}

export class Integrations {
	readonly audioMuse: AudioMuseConnection;
	readonly playbackReporting: PlaybackReportingConnection;

	constructor(deps: IntegrationsDeps) {
		this.audioMuse = deps.audioMuse;
		this.playbackReporting = deps.playbackReporting;
	}

	subscribe(listener: () => void): () => void {
		const unsubscribes = [
			this.audioMuse.subscribe(listener),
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
			audioMuse: this.audioMuse.transport(live),
			playbackReporting: this.playbackReporting.transport(live),
		};
	}
}

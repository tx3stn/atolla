import type { AudioMuseConnection } from './audiomuse/Connection';
import type { AudioMuseTransport } from './audiomuse/Transport';

export interface IntegrationTransports {
	audioMuse: AudioMuseTransport | null;
}

interface IntegrationsDeps {
	audioMuse: AudioMuseConnection;
}

export class Integrations {
	constructor(private readonly deps: IntegrationsDeps) {}

	subscribe(listener: () => void): () => void {
		return this.deps.audioMuse.subscribe(listener);
	}

	transports(live: boolean): IntegrationTransports {
		return {
			audioMuse: this.deps.audioMuse.transport(live),
		};
	}
}

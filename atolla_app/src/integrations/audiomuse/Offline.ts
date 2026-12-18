import type { AudioMuseMatch } from './Models';
import type { AudioMuseTransport } from './Transport';

export class OfflineAudioMuseTransport implements AudioMuseTransport {
	searchDescription(): Promise<Array<AudioMuseMatch>> {
		return Promise.resolve([]);
	}

	searchLyrics(): Promise<Array<AudioMuseMatch>> {
		return Promise.resolve([]);
	}
}

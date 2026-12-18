import type { AudioMuseMatch } from './Models';
import type { AudioMuseTransport } from './Transport';

export class OfflineAudioMuseTransport implements AudioMuseTransport {
	searchLyrics(): Promise<Array<AudioMuseMatch>> {
		return Promise.resolve([]);
	}
}

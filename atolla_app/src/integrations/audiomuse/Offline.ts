import type { AudioMuseMatch } from './Models';
import type { AudioMuseTransport } from './Transport';

export class OfflineAudioMuseTransport implements AudioMuseTransport {
	forYouMix(): Promise<Array<string>> {
		return Promise.resolve([]);
	}

	searchDescription(): Promise<Array<AudioMuseMatch>> {
		return Promise.resolve([]);
	}

	searchLyrics(): Promise<Array<AudioMuseMatch>> {
		return Promise.resolve([]);
	}
}

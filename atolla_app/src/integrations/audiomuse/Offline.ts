import type { Track } from 'atolla_core/src/models/Track';
import { buildForYouMix } from 'atolla_player/src/services/ForYouMix';
import type { AudioMuseMatch } from './Models';
import type { AudioMuseTransport } from './Transport';

export class OfflineAudioMuseTransport implements AudioMuseTransport {
	constructor(private readonly downloadedTracks: () => Array<Track>) {}

	forYouMix(limit: number): Promise<Array<string>> {
		return Promise.resolve(
			buildForYouMix(this.downloadedTracks(), {
				limit,
			}).map((track) => track.id),
		);
	}

	searchDescription(): Promise<Array<AudioMuseMatch>> {
		return Promise.resolve([]);
	}

	searchLyrics(): Promise<Array<AudioMuseMatch>> {
		return Promise.resolve([]);
	}
}

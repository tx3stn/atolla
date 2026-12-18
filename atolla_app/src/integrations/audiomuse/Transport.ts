import type { AudioMuseMatch } from './Models';

export interface AudioMuseTransport {
	forYouMix(limit: number): Promise<Array<string>>;
	searchDescription(query: string, limit: number): Promise<Array<AudioMuseMatch>>;
	searchLyrics(query: string, limit: number): Promise<Array<AudioMuseMatch>>;
}

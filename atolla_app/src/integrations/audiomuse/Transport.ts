import type { AudioMuseMatch } from './Models';

export interface AudioMuseTransport {
	searchDescription(query: string, limit: number): Promise<Array<AudioMuseMatch>>;
	searchLyrics(query: string, limit: number): Promise<Array<AudioMuseMatch>>;
}

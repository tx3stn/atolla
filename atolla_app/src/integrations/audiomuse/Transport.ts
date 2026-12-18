import type { AudioMuseMatch } from './Models';

export interface AudioMuseTransport {
	searchLyrics(query: string, limit: number): Promise<Array<AudioMuseMatch>>;
}

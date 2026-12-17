import type { StoredLyrics } from '../stores/LyricsStore';

const accents = /[\u0300-\u036f]/g;
const apostrophes = /['`\u2018\u2019\u02bc]/g;
const separators = /[^\p{L}\p{N}]+/gu;

export function rankLyricsMatches(
	entries: ReadonlyArray<StoredLyrics>,
	query: string,
	limit: number,
): Array<string> {
	const phrase = normalize(query);
	if (!phrase) {
		return [];
	}

	const needle = ` ${phrase} `;
	return entries
		.map((entry) => ({
			count: countOccurrences(` ${normalize(lyricsText(entry))} `, needle),
			trackId: entry.trackId,
		}))
		.filter((match) => match.count > 0)
		.sort((a, b) => b.count - a.count)
		.slice(0, limit)
		.map((match) => match.trackId);
}

function countOccurrences(haystack: string, needle: string): number {
	let count = 0;
	let index = haystack.indexOf(needle);
	while (index !== -1) {
		count += 1;
		index = haystack.indexOf(needle, index + needle.length - 1);
	}
	return count;
}

function lyricsText(entry: StoredLyrics): string {
	return entry.lyrics.lines.map((line) => line.text).join(' ');
}

function normalize(text: string): string {
	return text
		.normalize('NFD')
		.replace(accents, '')
		.toLowerCase()
		.replace(apostrophes, '')
		.replace(separators, ' ')
		.trim();
}

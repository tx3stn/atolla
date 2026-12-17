import { describe, expect, it } from 'bun:test';
import type { StoredLyrics } from '../stores/LyricsStore';
import { rankLyricsMatches } from './LyricsSearch';

function stored(trackId: string, ...lines: Array<string>): StoredLyrics {
	return {
		lyrics: {
			lines: lines.map((text) => ({
				text,
			})),
			synced: false,
		},
		trackId,
	};
}

describe('rankLyricsMatches', () => {
	it('finds a track whose lyrics contain the phrase', () => {
		const entries = [
			stored('surfing', 'on a long and lonesome highway', 'when I turn the page'),
			stored('other', 'something else entirely'),
		];

		expect(rankLyricsMatches(entries, 'when I turn the page', 10)).toEqual([
			'surfing',
		]);
	});

	it('ignores case, punctuation and accents on both sides', () => {
		const entries = [
			stored('cafe', 'Meet me at the Café, darling!'),
		];

		expect(rankLyricsMatches(entries, 'meet me at the cafe darling', 10)).toEqual([
			'cafe',
		]);
		expect(rankLyricsMatches(entries, 'THE CAFÉ... DARLING', 10)).toEqual([
			'cafe',
		]);
	});

	it('treats words with and without apostrophes as the same', () => {
		const entries = [
			stored('straight', "don't stop me now"),
			stored('curly', 'don’t stop me now'),
			stored('none', 'dont stop me now'),
		];

		expect(rankLyricsMatches(entries, "don't stop", 10)).toEqual([
			'straight',
			'curly',
			'none',
		]);
		expect(rankLyricsMatches(entries, 'dont stop', 10)).toEqual([
			'straight',
			'curly',
			'none',
		]);
	});

	it('matches whole words only', () => {
		const entries = [
			stored('glove', 'a glove on the hand'),
			stored('pages', 'turning the pages slowly'),
		];

		expect(rankLyricsMatches(entries, 'love', 10)).toEqual([]);
		expect(rankLyricsMatches(entries, 'the page', 10)).toEqual([]);
	});

	it('matches a phrase that runs across two lines', () => {
		const entries = [
			stored('split', 'and here I am', 'up on the stage'),
		];

		expect(rankLyricsMatches(entries, 'here I am up on the stage', 10)).toEqual([
			'split',
		]);
	});

	it('ranks tracks that repeat the phrase most first, keeping store order for ties', () => {
		const entries = [
			stored('once-a', 'hold on'),
			stored('three-times', 'hold on', 'hold on', 'hold on'),
			stored('once-b', 'just hold on'),
			stored('twice', 'hold on hold on'),
		];

		expect(rankLyricsMatches(entries, 'hold on', 10)).toEqual([
			'three-times',
			'twice',
			'once-a',
			'once-b',
		]);
	});

	it('returns at most the limit', () => {
		const entries = [
			stored('first', 'la la la'),
			stored('second', 'la la'),
			stored('third', 'la'),
		];

		expect(rankLyricsMatches(entries, 'la', 2)).toEqual([
			'first',
			'second',
		]);
	});

	it('finds nothing for a query with no words', () => {
		const entries = [
			stored('punctuated', '!!! ... ???'),
		];

		expect(rankLyricsMatches(entries, '  ?!  ', 10)).toEqual([]);
	});
});

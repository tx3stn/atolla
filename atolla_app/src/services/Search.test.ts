import { describe, expect, it } from 'bun:test';
import type { SearchResults } from 'atolla_core/src/models/Search';
import type { Track } from 'atolla_core/src/models/Track';
import type { CancelablePromise } from 'valdi_core/src/CancelablePromise';
import type { AudioMuseMatch } from '../integrations/audiomuse/Models';
import { findTracksInOrder, runSearch, type SearchSources } from './Search';

function track(id: string): Track {
	return {
		duration: 100,
		id,
		name: id,
	};
}

function nameResults(tracks: Array<Track>): SearchResults {
	return {
		albums: [
			{
				artistId: 'artist-1',
				artistName: 'Minus the Bear',
				id: 'album-1',
				name: 'Menos el Oso',
			},
		],
		artists: [],
		playlists: [],
		tracks,
	};
}

function match(id: string, similarity: number): AudioMuseMatch {
	return {
		item_id: id,
		similarity,
	};
}

function answer(
	matches: Array<AudioMuseMatch> | Error | undefined,
): Promise<Array<AudioMuseMatch>> {
	return matches instanceof Error ? Promise.reject(matches) : Promise.resolve(matches ?? []);
}

function createSources(options: {
	audioMuseDescriptionMatches?: Array<AudioMuseMatch> | Error;
	audioMuseLyricsMatches?: Array<AudioMuseMatch> | Error;
	library: Array<Track>;
	lyricsMatches?: Array<string> | Error;
	lookupError?: Error;
	nameMatches?: Array<Track> | Error;
}) {
	const audioMuseSearches: Array<{
		limit: number;
		query: string;
		search: string;
	}> = [];
	const lookups: Array<Array<string>> = [];
	const connected =
		options.audioMuseDescriptionMatches !== undefined ||
		options.audioMuseLyricsMatches !== undefined;
	const sources: SearchSources = {
		audioMuse: !connected
			? null
			: {
					forYouMix: () => Promise.resolve([]),
					searchDescription: (query, limit) => {
						audioMuseSearches.push({
							limit,
							query,
							search: 'description',
						});
						return answer(options.audioMuseDescriptionMatches);
					},
					searchLyrics: (query, limit) => {
						audioMuseSearches.push({
							limit,
							query,
							search: 'lyrics',
						});
						return answer(options.audioMuseLyricsMatches);
					},
				},
		lyrics: {
			findPhrase: () =>
				options.lyricsMatches instanceof Error
					? Promise.reject(options.lyricsMatches)
					: Promise.resolve(options.lyricsMatches ?? []),
		},
		transport: {
			getTracksByIds: (ids: Array<string>) => {
				lookups.push(ids);
				if (options.lookupError) {
					return Promise.reject(options.lookupError);
				}
				return Promise.resolve(
					[
						...options.library,
					]
						.reverse()
						.filter((candidate) => ids.includes(candidate.id)),
				);
			},
			search: () =>
				options.nameMatches instanceof Error
					? Promise.reject(options.nameMatches)
					: Promise.resolve(nameResults(options.nameMatches ?? [])),
		},
	};

	return {
		audioMuseSearches,
		lookups,
		sources,
	};
}

describe('runSearch', () => {
	it('puts lyrics matches after name matches, in lyrics rank order', async () => {
		const { sources } = createSources({
			library: [
				track('chorus'),
				track('verse'),
			],
			lyricsMatches: [
				'chorus',
				'verse',
			],
			nameMatches: [
				track('title-match'),
			],
		});

		const { results } = await runSearch('hold on', sources);

		expect(results.tracks.map((found) => found.id)).toEqual([
			'title-match',
			'chorus',
			'verse',
		]);
		expect(results.albums.map((album) => album.id)).toEqual([
			'album-1',
		]);
	});

	it('shows a track found by name and by lyrics once, in its name position', async () => {
		const { sources } = createSources({
			library: [
				track('both'),
				track('lyrics-only'),
			],
			lyricsMatches: [
				'both',
				'lyrics-only',
			],
			nameMatches: [
				track('both'),
			],
		});

		const { results } = await runSearch('hold on', sources);

		expect(results.tracks.map((found) => found.id)).toEqual([
			'both',
			'lyrics-only',
		]);
	});

	it('drops lyrics matches the transport does not return', async () => {
		const { sources } = createSources({
			library: [
				track('downloaded'),
			],
			lyricsMatches: [
				'not-downloaded',
				'downloaded',
			],
		});

		const { results } = await runSearch('hold on', sources);

		expect(results.tracks.map((found) => found.id)).toEqual([
			'downloaded',
		]);
	});

	it('skips the track lookup when no lyrics match', async () => {
		const { lookups, sources } = createSources({
			library: [],
			nameMatches: [
				track('title-match'),
			],
		});

		await runSearch('hold on', sources);

		expect(lookups).toEqual([]);
	});

	it('leaves lyrics matches out when finding them fails', async () => {
		const { sources } = createSources({
			library: [],
			lyricsMatches: new Error('store unavailable'),
			nameMatches: [
				track('title-match'),
			],
		});

		const { results } = await runSearch('hold on', sources);

		expect(results.tracks.map((found) => found.id)).toEqual([
			'title-match',
		]);
	});

	it('leaves lyrics matches out when looking up their tracks fails', async () => {
		const { sources } = createSources({
			library: [],
			lookupError: new Error('server unreachable'),
			lyricsMatches: [
				'chorus',
			],
			nameMatches: [
				track('title-match'),
			],
		});

		const { results } = await runSearch('hold on', sources);

		expect(results.tracks.map((found) => found.id)).toEqual([
			'title-match',
		]);
	});

	it('asks audiomuse for up to 10 lyrics matches and up to 200 descriptive matches', async () => {
		const { audioMuseSearches, sources } = createSources({
			audioMuseDescriptionMatches: [],
			audioMuseLyricsMatches: [],
			library: [],
		});

		await runSearch('calm piano', sources);

		expect(audioMuseSearches).toEqual([
			{
				limit: 200,
				query: 'calm piano',
				search: 'description',
			},
			{
				limit: 10,
				query: 'calm piano',
				search: 'lyrics',
			},
		]);
	});

	it('puts audiomuse lyrics matches after local lyrics matches, in audiomuse rank order', async () => {
		const { sources } = createSources({
			audioMuseLyricsMatches: [
				match('audiomuse-first', 0.8),
				match('audiomuse-second', 0.71),
			],
			library: [
				track('audiomuse-first'),
				track('audiomuse-second'),
				track('local'),
			],
			lyricsMatches: [
				'local',
			],
			nameMatches: [
				track('title-match'),
			],
		});

		const { results } = await runSearch('hold on', sources);

		expect(results.tracks.map((found) => found.id)).toEqual([
			'title-match',
			'local',
			'audiomuse-first',
			'audiomuse-second',
		]);
	});

	it('keeps audiomuse lyrics matches with a similarity of 0.7 or higher', async () => {
		const { sources } = createSources({
			audioMuseLyricsMatches: [
				match('close', 0.7),
				match('too-far', 0.69),
			],
			library: [
				track('close'),
				track('too-far'),
			],
		});

		const { results } = await runSearch('hold on', sources);

		expect(results.tracks.map((found) => found.id)).toEqual([
			'close',
		]);
	});

	it('shows a track found by local and audiomuse lyrics once, in its local position', async () => {
		const { sources } = createSources({
			audioMuseLyricsMatches: [
				match('both', 0.9),
				match('audiomuse-only', 0.7),
			],
			library: [
				track('audiomuse-only'),
				track('both'),
				track('local-only'),
			],
			lyricsMatches: [
				'local-only',
				'both',
			],
		});

		const { results } = await runSearch('hold on', sources);

		expect(results.tracks.map((found) => found.id)).toEqual([
			'local-only',
			'both',
			'audiomuse-only',
		]);
	});

	it('leaves audiomuse lyrics matches out when audiomuse fails', async () => {
		const { sources } = createSources({
			audioMuseLyricsMatches: new Error('lyrics search is disabled'),
			library: [
				track('local'),
			],
			lyricsMatches: [
				'local',
			],
		});

		const { results } = await runSearch('hold on', sources);

		expect(results.tracks.map((found) => found.id)).toEqual([
			'local',
		]);
	});

	it('looks up no tracks for audiomuse when nothing clears the similarity', async () => {
		const { lookups, sources } = createSources({
			audioMuseLyricsMatches: [
				match('too-far', 0.3),
			],
			library: [],
		});

		await runSearch('hold on', sources);

		expect(lookups).toEqual([]);
	});

	it('puts descriptive matches last, in audiomuse rank order', async () => {
		const { sources } = createSources({
			audioMuseDescriptionMatches: [
				match('sounds-first', 0.7),
				match('sounds-second', 0.6),
			],
			audioMuseLyricsMatches: [
				match('audiomuse-lyrics', 0.9),
			],
			library: [
				track('audiomuse-lyrics'),
				track('local'),
				track('sounds-first'),
				track('sounds-second'),
			],
			lyricsMatches: [
				'local',
			],
			nameMatches: [
				track('title-match'),
			],
		});

		const { results } = await runSearch('calm piano', sources);

		expect(results.tracks.map((found) => found.id)).toEqual([
			'title-match',
			'local',
			'audiomuse-lyrics',
			'sounds-first',
			'sounds-second',
		]);
	});

	it('keeps descriptive matches with a similarity of 0.5 or higher', async () => {
		const { sources } = createSources({
			audioMuseDescriptionMatches: [
				match('close', 0.5),
				match('too-far', 0.499),
			],
			library: [
				track('close'),
				track('too-far'),
			],
		});

		const { results } = await runSearch('calm piano', sources);

		expect(results.tracks.map((found) => found.id)).toEqual([
			'close',
		]);
	});

	it('shows the first 10 descriptive matches that clear the similarity', async () => {
		const close = Array.from(
			{
				length: 12,
			},
			(_, index) => match(`close-${index}`, 0.9 - index * 0.01),
		);
		const { sources } = createSources({
			audioMuseDescriptionMatches: [
				close[0],
				match('too-far', 0.499),
				...close.slice(1),
			],
			library: [
				...close.map((closeMatch) => track(closeMatch.item_id)),
				track('too-far'),
			],
		});

		const { results } = await runSearch('calm piano', sources);

		expect(results.tracks.map((found) => found.id)).toEqual(
			close.slice(0, 10).map((closeMatch) => closeMatch.item_id),
		);
	});

	it('leaves descriptive matches out when audiomuse fails, keeping its lyrics matches', async () => {
		const { sources } = createSources({
			audioMuseDescriptionMatches: new Error('descriptive search is disabled'),
			audioMuseLyricsMatches: [
				match('audiomuse-lyrics', 0.9),
			],
			library: [
				track('audiomuse-lyrics'),
			],
		});

		const { results } = await runSearch('calm piano', sources);

		expect(results.tracks.map((found) => found.id)).toEqual([
			'audiomuse-lyrics',
		]);
	});

	it('fails when the name search fails', async () => {
		const failure = new Error('server unreachable');
		const { sources } = createSources({
			library: [],
			nameMatches: failure,
		});

		await expect(runSearch('hold on', sources)).rejects.toBe(failure);
	});

	it('cancels the in-flight name search when canceled', () => {
		let canceled = 0;
		const pending = new Promise<SearchResults>(() => {}) as CancelablePromise<SearchResults>;
		pending.cancel = () => {
			canceled += 1;
		};
		const { sources } = createSources({
			library: [],
		});
		sources.transport.search = () => pending;

		runSearch('hold on', sources).cancel?.();

		expect(canceled).toBe(1);
	});

	describe('descriptive mix', () => {
		function closeMatches(count: number): Array<AudioMuseMatch> {
			return Array.from(
				{
					length: count,
				},
				(_, index) => match(`close-${index}`, 0.9 - index * 0.01),
			);
		}

		it('offers no mix when 10 descriptive matches clear the similarity', async () => {
			const close = closeMatches(10);
			const { sources } = createSources({
				audioMuseDescriptionMatches: close,
				library: close.map((closeMatch) => track(closeMatch.item_id)),
			});

			const { descriptionMix } = await runSearch('calm piano', sources);

			expect(descriptionMix).toEqual([]);
		});

		it('offers every match that clears the similarity, in audiomuse rank order, once more than 10 do', async () => {
			const close = closeMatches(11);
			const { sources } = createSources({
				audioMuseDescriptionMatches: [
					...close,
					match('too-far', 0.3),
				],
				library: [],
			});

			const { descriptionMix } = await runSearch('calm piano', sources);

			expect(descriptionMix).toEqual(close.map((closeMatch) => closeMatch.item_id));
		});

		it('offers no mix when audiomuse fails', async () => {
			const { sources } = createSources({
				audioMuseDescriptionMatches: new Error('descriptive search is disabled'),
				library: [],
			});

			const { descriptionMix } = await runSearch('calm piano', sources);

			expect(descriptionMix).toEqual([]);
		});

		it('offers no mix without audiomuse', async () => {
			const { sources } = createSources({
				library: [],
			});

			const { descriptionMix } = await runSearch('calm piano', sources);

			expect(descriptionMix).toEqual([]);
		});
	});
});

describe('findTracksInOrder', () => {
	it('answers with the tracks in the order of the ids, dropping ids the transport does not return', async () => {
		const { sources } = createSources({
			library: [
				track('first'),
				track('second'),
				track('third'),
			],
		});

		const tracks = await findTracksInOrder(sources.transport, [
			'third',
			'missing',
			'first',
			'second',
		]);

		expect(tracks.map((found) => found.id)).toEqual([
			'third',
			'first',
			'second',
		]);
	});
});

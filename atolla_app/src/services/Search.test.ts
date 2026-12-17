import { describe, expect, it } from 'bun:test';
import type { SearchResults } from 'atolla_core/src/models/Search';
import type { Track } from 'atolla_core/src/models/Track';
import type { CancelablePromise } from 'valdi_core/src/CancelablePromise';
import { runSearch, type SearchSources } from './Search';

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

function createSources(options: {
	library: Array<Track>;
	lyricsMatches?: Array<string> | Error;
	lookupError?: Error;
	nameMatches?: Array<Track> | Error;
}) {
	const lookups: Array<Array<string>> = [];
	const sources: SearchSources = {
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

		const results = await runSearch('hold on', sources);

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

		const results = await runSearch('hold on', sources);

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

		const results = await runSearch('hold on', sources);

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

		const results = await runSearch('hold on', sources);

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

		const results = await runSearch('hold on', sources);

		expect(results.tracks.map((found) => found.id)).toEqual([
			'title-match',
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
});

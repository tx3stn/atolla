import type { SearchResults } from 'atolla_core/src/models/Search';
import type { Track } from 'atolla_core/src/models/Track';
import { getLogger } from 'atolla_core/src/services/Logger';
import { cancelable, tracked } from 'atolla_core/src/transports/Cancelable';
import type { Transport } from 'atolla_core/src/transports/Transport';
import type { CancelablePromise, PromiseCanceler } from 'valdi_core/src/CancelablePromise';
import type { LyricsService } from './LyricsService';

const SEARCH_SOURCE_LIMIT = 10;

const log = getLogger('search');

export interface SearchSources {
	lyrics: Pick<LyricsService, 'findPhrase'>;
	transport: Pick<Transport, 'getTracksByIds' | 'search'>;
}

export function runSearch(query: string, sources: SearchSources): CancelablePromise<SearchResults> {
	return cancelable(async (canceler) => {
		const [results, lyricsTracks] = await Promise.all([
			tracked(canceler, sources.transport.search(query)),
			findLyricsTracks(canceler, query, sources),
		]);

		return {
			...results,
			tracks: appendUnseen(results.tracks, lyricsTracks),
		};
	});
}

function appendUnseen(tracks: ReadonlyArray<Track>, more: ReadonlyArray<Track>): Array<Track> {
	const seen = new Set(tracks.map((track) => track.id));
	return [
		...tracks,
		...more.filter((track) => !seen.has(track.id)),
	];
}

async function findLyricsTracks(
	canceler: PromiseCanceler,
	query: string,
	sources: SearchSources,
): Promise<Array<Track>> {
	try {
		const ids = await sources.lyrics.findPhrase(query, SEARCH_SOURCE_LIMIT);
		if (ids.length === 0) {
			return [];
		}

		const tracks = await tracked(canceler, sources.transport.getTracksByIds(ids));
		return inIdOrder(tracks, ids);
	} catch (error) {
		if (!canceler.canceled) {
			log.warn('lyrics matches left out', {
				message: error instanceof Error ? error.message : String(error),
			});
		}
		return [];
	}
}

function inIdOrder(tracks: ReadonlyArray<Track>, ids: ReadonlyArray<string>): Array<Track> {
	const byId = new Map(
		tracks.map((track) => [
			track.id,
			track,
		]),
	);
	return ids.flatMap((id) => {
		const track = byId.get(id);
		return track
			? [
					track,
				]
			: [];
	});
}

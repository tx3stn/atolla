import type { SearchResults } from 'atolla_core/src/models/Search';
import type { Track } from 'atolla_core/src/models/Track';
import { getLogger } from 'atolla_core/src/services/Logger';
import { cancelable, tracked } from 'atolla_core/src/transports/Cancelable';
import { INSTANT_MIX_LIMIT, type Transport } from 'atolla_core/src/transports/Transport';
import type { CancelablePromise, PromiseCanceler } from 'valdi_core/src/CancelablePromise';
import type { AudioMuseMatch } from '../integrations/audiomuse/Models';
import type { AudioMuseTransport } from '../integrations/audiomuse/Transport';
import type { LyricsService } from './LyricsService';

const DESCRIPTION_MIN_SIMILARITY = 0.5;
const LYRICS_MIN_SIMILARITY = 0.7;
const SEARCH_SOURCE_LIMIT = 10;

const log = getLogger('search');

export interface SearchSources {
	audioMuse: AudioMuseTransport | null;
	lyrics: Pick<LyricsService, 'findPhrase'>;
	transport: Pick<Transport, 'getTracksByIds' | 'search'>;
}

export interface SearchOutcome {
	descriptionMix: Array<string>;
	results: SearchResults;
}

export async function findTracksInOrder(
	transport: Pick<Transport, 'getTracksByIds'>,
	ids: Array<string>,
): Promise<Array<Track>> {
	return inIdOrder(await transport.getTracksByIds(ids), ids);
}

export function runSearch(query: string, sources: SearchSources): CancelablePromise<SearchOutcome> {
	return cancelable(async (canceler) => {
		const descriptionIds = findAudioMuseDescription(sources.audioMuse, query);
		const [results, lyricsTracks, audioMuseLyricsTracks, descriptionTracks, descriptionMix] =
			await Promise.all([
				tracked(canceler, sources.transport.search(query)),
				findTracks(canceler, 'lyrics', sources, () =>
					sources.lyrics.findPhrase(query, SEARCH_SOURCE_LIMIT),
				),
				findTracks(canceler, 'audiomuse lyrics', sources, () =>
					findAudioMuseLyrics(sources.audioMuse, query),
				),
				findTracks(canceler, 'audiomuse description', sources, async () =>
					(await descriptionIds).slice(0, SEARCH_SOURCE_LIMIT),
				),
				descriptionIds.then(
					(ids) => (ids.length > SEARCH_SOURCE_LIMIT ? ids : []),
					(): Array<string> => [],
				),
			]);

		return {
			descriptionMix,
			results: {
				...results,
				tracks: firstOfEach([
					...results.tracks,
					...lyricsTracks,
					...audioMuseLyricsTracks,
					...descriptionTracks,
				]),
			},
		};
	});
}

function closeMatchIds(
	matches: ReadonlyArray<AudioMuseMatch>,
	minSimilarity: number,
): Array<string> {
	return matches.filter((match) => match.similarity >= minSimilarity).map((match) => match.item_id);
}

async function findAudioMuseDescription(
	audioMuse: AudioMuseTransport | null,
	query: string,
): Promise<Array<string>> {
	if (!audioMuse) {
		return [];
	}

	return closeMatchIds(
		await audioMuse.searchDescription(query, INSTANT_MIX_LIMIT),
		DESCRIPTION_MIN_SIMILARITY,
	);
}

async function findAudioMuseLyrics(
	audioMuse: AudioMuseTransport | null,
	query: string,
): Promise<Array<string>> {
	if (!audioMuse) {
		return [];
	}

	return closeMatchIds(
		await audioMuse.searchLyrics(query, SEARCH_SOURCE_LIMIT),
		LYRICS_MIN_SIMILARITY,
	);
}

async function findTracks(
	canceler: PromiseCanceler,
	source: string,
	sources: SearchSources,
	findIds: () => Promise<Array<string>>,
): Promise<Array<Track>> {
	try {
		const ids = await findIds();
		if (ids.length === 0) {
			return [];
		}

		const tracks = await tracked(canceler, sources.transport.getTracksByIds(ids));
		return inIdOrder(tracks, ids);
	} catch (error) {
		if (!canceler.canceled) {
			log.warn('matches left out', {
				message: error instanceof Error ? error.message : String(error),
				source,
			});
		}
		return [];
	}
}

function firstOfEach(tracks: ReadonlyArray<Track>): Array<Track> {
	const seen = new Set<string>();
	return tracks.filter((track) => {
		if (seen.has(track.id)) {
			return false;
		}
		seen.add(track.id);
		return true;
	});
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

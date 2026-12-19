import type { Track } from 'atolla_core/src/models/Track';
import { INSTANT_MIX_LIMIT } from 'atolla_core/src/transports/Transport';
import { shuffle, spreadAcrossAlbums } from './InstantMix';

const DAY_MS = 24 * 60 * 60 * 1000;
const HALF_LIFE_DAYS = 30;
const MAX_FILL_TRACKS_PER_ARTIST = 3;
const SEED_COUNT = 20;
const UNDATED_SEED_WEIGHT = 0.25;

export interface ForYouMixOptions {
	limit?: number;
	now?: number;
	random?: () => number;
}

export function buildForYouMix(
	tracks: ReadonlyArray<Track>,
	options: ForYouMixOptions = {},
): Array<Track> {
	const limit = options.limit ?? INSTANT_MIX_LIMIT;
	const now = options.now ?? Date.now();
	const random = options.random ?? Math.random;

	const seeds = tracks
		.filter((track) => (track.playCount ?? 0) > 0)
		.sort((left, right) => (right.playCount ?? 0) - (left.playCount ?? 0))
		.slice(0, SEED_COUNT);
	const seedIds = new Set(seeds.map((seed) => seed.id));
	const ranked = rankByScore(
		tracks.filter((track) => !seedIds.has(track.id)),
		seedGenreWeights(seeds, now),
		random,
	);

	return [
		...seeds,
		...spreadAcrossAlbums(applyFilters(ranked, seeds), limit - seeds.length, null),
	].slice(0, limit);
}

function applyFilters(ranked: Array<Track>, seeds: Array<Track>): Array<Track> {
	const claimedKeys = new Set(seeds.map(sameSongKey));
	const countsByArtistId = new Map<string, number>();
	const kept: Array<Track> = [];

	for (const track of ranked) {
		const key = sameSongKey(track);
		if (key !== null && claimedKeys.has(key)) {
			continue;
		}

		const artistCount = track.artistId ? (countsByArtistId.get(track.artistId) ?? 0) : 0;
		if (artistCount >= MAX_FILL_TRACKS_PER_ARTIST) {
			continue;
		}

		if (key !== null) {
			claimedKeys.add(key);
		}
		if (track.artistId) {
			countsByArtistId.set(track.artistId, artistCount + 1);
		}
		kept.push(track);
	}

	return kept;
}

function genreScore(track: Track, genreWeights: Map<string, number>): number {
	let score = 0;
	for (const genre of track.genres ?? []) {
		score += genreWeights.get(genre.id) ?? 0;
	}
	return score;
}

function rankByScore(
	candidates: Array<Track>,
	genreWeights: Map<string, number>,
	random: () => number,
): Array<Track> {
	const tracksByScore = new Map<number, Array<Track>>();
	for (const track of candidates) {
		const score = genreScore(track, genreWeights);
		if (score === 0) {
			continue;
		}

		const tied = tracksByScore.get(score);
		if (tied) {
			tied.push(track);
		} else {
			tracksByScore.set(score, [
				track,
			]);
		}
	}

	return [
		...tracksByScore.keys(),
	]
		.sort((left, right) => right - left)
		.flatMap((score) => shuffle(tracksByScore.get(score) ?? [], random));
}

function recencyWeight(lastPlayedAt: string | undefined, now: number): number {
	const playedAt = lastPlayedAt ? Date.parse(lastPlayedAt) : Number.NaN;
	if (Number.isNaN(playedAt)) {
		return UNDATED_SEED_WEIGHT;
	}

	const daysSincePlayed = Math.max(0, Math.floor((now - playedAt) / DAY_MS));
	return 0.5 ** (daysSincePlayed / HALF_LIFE_DAYS);
}

function sameSongKey(track: Track): string | null {
	const title = track.name.trim().toLowerCase();
	if (title === '') {
		return null;
	}

	return JSON.stringify([
		title,
		(track.artistName ?? '').trim().toLowerCase(),
	]);
}

function seedGenreWeights(seeds: Array<Track>, now: number): Map<string, number> {
	const weights = new Map<string, number>();
	for (const seed of seeds) {
		const weight = recencyWeight(seed.lastPlayedAt, now);
		for (const genre of seed.genres ?? []) {
			weights.set(genre.id, (weights.get(genre.id) ?? 0) + weight);
		}
	}
	return weights;
}

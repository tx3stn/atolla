import { describe, expect, it } from 'bun:test';
import type { Track } from 'atolla_core/src/models/Track';
import { OfflineAudioMuseTransport } from './Offline';

function makeTrack(id: string, overrides: Partial<Track> = {}): Track {
	return {
		duration: 180,
		genres: [
			{
				id: 'genre-metal',
				name: 'metal',
			},
		],
		id,
		name: id,
		...overrides,
	};
}

describe('OfflineAudioMuseTransport', () => {
	it('builds the for you mix from the downloaded tracks', async () => {
		const transport = new OfflineAudioMuseTransport(() => [
			makeTrack('my-garden'),
			makeTrack('serenity', {
				playCount: 4,
			}),
		]);

		expect(await transport.forYouMix(200)).toEqual([
			'serenity',
			'my-garden',
		]);
	});

	it('stops the for you mix at the limit', async () => {
		const transport = new OfflineAudioMuseTransport(() => [
			makeTrack('my-garden'),
			makeTrack('serenity', {
				playCount: 4,
			}),
		]);

		expect(await transport.forYouMix(1)).toEqual([
			'serenity',
		]);
	});
});

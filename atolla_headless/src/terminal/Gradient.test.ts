import { describe, expect, it } from 'bun:test';
import { BELL_STOPS, channels, sample, TENTACLE_STOPS } from './Gradient';

describe('channels', () => {
	it('splits a hex colour into rgb', () => {
		expect(channels('#12DDB9')).toEqual([
			0x12,
			0xdd,
			0xb9,
		]);
	});

	it('handles a channel of zero', () => {
		expect(channels('#00917F')).toEqual([
			0,
			0x91,
			0x7f,
		]);
	});
});

describe('sample', () => {
	it('returns the stop colour exactly at a stop offset', () => {
		expect(sample(BELL_STOPS, 0)).toBe('#12ddb9');
		expect(sample(BELL_STOPS, 0.5)).toBe('#00a892');
		expect(sample(BELL_STOPS, 1)).toBe('#005a57');
	});

	it('interpolates between the bracketing stops', () => {
		expect(sample(BELL_STOPS, 0.25)).toBe('#09c3a6');
	});

	it('clamps out-of-range positions to the end stops', () => {
		expect(sample(BELL_STOPS, -3)).toBe(sample(BELL_STOPS, 0));
		expect(sample(BELL_STOPS, 12)).toBe(sample(BELL_STOPS, 1));
	});

	it('keeps every channel between the bracketing stops', () => {
		for (let i = 0; i <= 100; i++) {
			const [red, green, blue] = channels(sample(TENTACLE_STOPS, i / 100));
			expect(red).toBe(0);
			expect(green).toBeGreaterThanOrEqual(0x40);
			expect(green).toBeLessThanOrEqual(0x91);
			expect(blue).toBeGreaterThanOrEqual(0x3f);
			expect(blue).toBeLessThanOrEqual(0x7f);
		}
	});
});

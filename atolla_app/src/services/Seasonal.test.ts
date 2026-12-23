import { describe, expect, it } from 'bun:test';
import { isSnowDay } from './Seasonal';

describe('isSnowDay', () => {
	it('snows on Christmas Eve, Christmas Day and Boxing Day', () => {
		expect(isSnowDay(new Date(2026, 11, 24))).toBe(true);
		expect(isSnowDay(new Date(2026, 11, 25, 23, 59))).toBe(true);
		expect(isSnowDay(new Date(2031, 11, 26))).toBe(true);
	});

	it('does not snow on any other day', () => {
		expect(isSnowDay(new Date(2026, 11, 23, 23, 59))).toBe(false);
		expect(isSnowDay(new Date(2026, 11, 27))).toBe(false);
		expect(isSnowDay(new Date(2027, 0, 25))).toBe(false);
		expect(isSnowDay(new Date(2026, 10, 24))).toBe(false);
	});
});

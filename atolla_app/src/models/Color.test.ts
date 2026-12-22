import { describe, expect, it } from 'bun:test';
import { isLightColor } from './Color';

describe('isLightColor', () => {
	it('counts a colour as light from an HSL lightness of 0.5', () => {
		expect(isLightColor('#808080')).toBe(true);
		expect(isLightColor('#7f7f7f')).toBe(false);
	});

	it('uses HSL lightness like the palette text colour, so pure red is light', () => {
		expect(isLightColor('#ff0000')).toBe(true);
	});
});

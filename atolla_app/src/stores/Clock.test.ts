import { describe, expect, it } from 'bun:test';
import { Clock } from './Clock';

const REAL_NOW = new Date(2026, 11, 23, 19, 30);
const CHRISTMAS_EVE = new Date(2026, 11, 24);

describe('Clock', () => {
	it('gives the real date until a date is set', () => {
		const clock = new Clock(() => REAL_NOW);

		expect(clock.today()).toEqual(REAL_NOW);
	});

	it('gives the set date in place of the real one', () => {
		const clock = new Clock(() => REAL_NOW);

		clock.setDate(CHRISTMAS_EVE);

		expect(clock.today()).toEqual(CHRISTMAS_EVE);
	});

	it('still gives the real date as the real today while a date is set', () => {
		const clock = new Clock(() => REAL_NOW);

		clock.setDate(CHRISTMAS_EVE);

		expect(clock.realToday()).toEqual(REAL_NOW);
	});

	it('goes back to the real date when reset to today', () => {
		const clock = new Clock(() => REAL_NOW);
		clock.setDate(CHRISTMAS_EVE);

		clock.resetToToday();

		expect(clock.today()).toEqual(REAL_NOW);
	});

	it('tells subscribers when the date is set or reset', () => {
		const clock = new Clock(() => REAL_NOW);
		let notified = 0;
		clock.subscribe(() => {
			notified += 1;
		});

		clock.setDate(CHRISTMAS_EVE);
		clock.resetToToday();

		expect(notified).toBe(2);
	});

	it('stops telling a subscriber once it unsubscribes', () => {
		const clock = new Clock(() => REAL_NOW);
		let notified = 0;
		const unsubscribe = clock.subscribe(() => {
			notified += 1;
		});

		unsubscribe();
		clock.setDate(CHRISTMAS_EVE);

		expect(notified).toBe(0);
	});
});

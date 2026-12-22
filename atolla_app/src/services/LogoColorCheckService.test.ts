import { describe, expect, it } from 'bun:test';
import { InMemoryKeyValueStore } from 'atolla_core/src/stores/KeyValueStore';
import type { LogoColor } from '../models/Color';
import { LOGO_COLORS_KEY, LogoColorCheckService } from './LogoColorCheckService';

function extractorReturning(...results: Array<LogoColor | null>) {
	const calls: Array<string> = [];
	const extract = (identity: string): Promise<LogoColor | null> => {
		calls.push(identity);
		return Promise.resolve(results.length > 1 ? (results.shift() ?? null) : (results[0] ?? null));
	};
	return {
		calls,
		extract,
	};
}

describe('LogoColorCheckService', () => {
	it('has no color for a logo it has not checked', async () => {
		const extractor = extractorReturning('black');
		const service = new LogoColorCheckService(new InMemoryKeyValueStore(), extractor.extract);

		await service.ensureLoaded();

		expect(service.getColor('artist-1')).toBeUndefined();
		expect(extractor.calls).toEqual([]);
	});

	it('remembers the color of a checked logo', async () => {
		const extractor = extractorReturning('black');
		const service = new LogoColorCheckService(new InMemoryKeyValueStore(), extractor.extract);

		await service.check('artist-1');

		expect(service.getColor('artist-1')).toBe('black');
	});

	it('notifies subscribers when it learns a color', async () => {
		const extractor = extractorReturning('white');
		const service = new LogoColorCheckService(new InMemoryKeyValueStore(), extractor.extract);
		await service.ensureLoaded();
		let notified = 0;
		service.subscribe(() => {
			notified += 1;
		});

		await service.check('artist-1');

		expect(notified).toBe(1);
	});

	it('only checks a logo once', async () => {
		const extractor = extractorReturning('black');
		const service = new LogoColorCheckService(new InMemoryKeyValueStore(), extractor.extract);

		await Promise.all([
			service.check('artist-1'),
			service.check('artist-1'),
		]);
		await service.check('artist-1');

		expect(extractor.calls).toEqual([
			'artist-1',
		]);
	});

	it('remembers logos that are neither black nor white so they are not checked again', async () => {
		const extractor = extractorReturning('other');
		const service = new LogoColorCheckService(new InMemoryKeyValueStore(), extractor.extract);

		await service.check('artist-1');
		await service.check('artist-1');

		expect(service.getColor('artist-1')).toBe('other');
		expect(extractor.calls).toEqual([
			'artist-1',
		]);
	});

	it('reads saved colors in a new session without checking again', async () => {
		const store = new InMemoryKeyValueStore();
		await new LogoColorCheckService(store, extractorReturning('black').extract).check('artist-1');
		const extractor = extractorReturning('white');
		const service = new LogoColorCheckService(store, extractor.extract);

		await service.ensureLoaded();
		await service.check('artist-1');

		expect(service.getColor('artist-1')).toBe('black');
		expect(extractor.calls).toEqual([]);
	});

	it('starts with no colors when the saved colors cannot be read', async () => {
		const store = new InMemoryKeyValueStore();
		await store.storeString(LOGO_COLORS_KEY, 'not json');
		const service = new LogoColorCheckService(store, extractorReturning('black').extract);

		await service.ensureLoaded();

		expect(service.getColor('artist-1')).toBeUndefined();
	});

	it('checks again when the logo image is cached after a check found nothing', async () => {
		const extractor = extractorReturning(null, 'white');
		const service = new LogoColorCheckService(new InMemoryKeyValueStore(), extractor.extract);
		await service.check('artist-1');

		await service.handleImageCached('artist-1', 'artist_logo');

		expect(service.getColor('artist-1')).toBe('white');
	});

	it('treats a failed check like a logo that is not cached yet', async () => {
		let attempts = 0;
		const service = new LogoColorCheckService(new InMemoryKeyValueStore(), () => {
			attempts += 1;
			return attempts === 1 ? Promise.reject(new Error('decode failed')) : Promise.resolve('black');
		});
		await service.check('artist-1');

		await service.handleImageCached('artist-1', 'artist_logo');

		expect(service.getColor('artist-1')).toBe('black');
	});

	it('ignores cached images for logos nobody checked', async () => {
		const extractor = extractorReturning('black');
		const service = new LogoColorCheckService(new InMemoryKeyValueStore(), extractor.extract);
		await service.ensureLoaded();

		await service.handleImageCached('artist-1', 'artist_logo');

		expect(extractor.calls).toEqual([]);
	});

	it('ignores cached images in other categories', async () => {
		const extractor = extractorReturning(null, 'black');
		const service = new LogoColorCheckService(new InMemoryKeyValueStore(), extractor.extract);
		await service.check('artist-1');

		await service.handleImageCached('artist-1', 'artist_image');

		expect(extractor.calls).toEqual([
			'artist-1',
		]);
	});

	it('forgets every color when cleared, so logos are checked again', async () => {
		const store = new InMemoryKeyValueStore();
		const extractor = extractorReturning('black');
		const service = new LogoColorCheckService(store, extractor.extract);
		await service.check('artist-1');

		await service.clearAll();
		const nextSession = new LogoColorCheckService(store, extractorReturning('white').extract);
		await nextSession.ensureLoaded();

		expect(service.getColor('artist-1')).toBeUndefined();
		expect(nextSession.getColor('artist-1')).toBeUndefined();
	});

	describe('when readable logos is turned off', () => {
		it('checks no logos', async () => {
			const extractor = extractorReturning('black');
			const service = new LogoColorCheckService(new InMemoryKeyValueStore(), extractor.extract);
			await service.setEnabled(false);

			await service.check('artist-1');

			expect(extractor.calls).toEqual([]);
		});

		it('reports no color for a logo it already checked', async () => {
			const service = new LogoColorCheckService(
				new InMemoryKeyValueStore(),
				extractorReturning('black').extract,
			);
			await service.check('artist-1');

			await service.setEnabled(false);

			expect(service.getColor('artist-1')).toBeUndefined();
		});

		it('notifies subscribers so logos lose their tint', async () => {
			const service = new LogoColorCheckService(
				new InMemoryKeyValueStore(),
				extractorReturning('black').extract,
			);
			let notified = 0;
			service.subscribe(() => {
				notified += 1;
			});

			await service.setEnabled(false);

			expect(notified).toBe(1);
		});

		it('does not notify when the setting is unchanged', async () => {
			const service = new LogoColorCheckService(
				new InMemoryKeyValueStore(),
				extractorReturning('black').extract,
			);
			let notified = 0;
			service.subscribe(() => {
				notified += 1;
			});

			await service.setEnabled(true);

			expect(notified).toBe(0);
		});

		it('reports checked colors again when turned back on', async () => {
			const service = new LogoColorCheckService(
				new InMemoryKeyValueStore(),
				extractorReturning('black').extract,
			);
			await service.check('artist-1');
			await service.setEnabled(false);

			await service.setEnabled(true);

			expect(service.getColor('artist-1')).toBe('black');
		});

		it('checks the logos asked for while off once turned back on', async () => {
			const extractor = extractorReturning('black');
			const service = new LogoColorCheckService(new InMemoryKeyValueStore(), extractor.extract);
			await service.setEnabled(false);
			await service.check('artist-1');

			await service.setEnabled(true);

			expect(service.getColor('artist-1')).toBe('black');
		});
	});
});

import { describe, expect, it } from 'bun:test';
import { UrlQuery } from './UrlQuery';

describe('UrlQuery', () => {
	it('splits the path from the query', () => {
		expect(new UrlQuery('https://e.com/a?tag=xyz').path).toBe('https://e.com/a');
		expect(new UrlQuery('https://e.com/a').path).toBe('https://e.com/a');
	});

	it('reads a param', () => {
		expect(new UrlQuery('https://e.com/a?api_key=abc&tag=xyz').get('tag')).toBe('xyz');
	});

	it('decodes the value it reads', () => {
		expect(new UrlQuery('https://e.com/a?name=a%20b').get('name')).toBe('a b');
	});

	it('reads null for a param that is absent', () => {
		expect(new UrlQuery('https://e.com/a?tag=xyz').get('api_key')).toBeNull();
		expect(new UrlQuery('https://e.com/a').get('tag')).toBeNull();
	});

	it('does not match a param whose name only starts with the one asked for', () => {
		const query = new UrlQuery('https://e.com/a?tags=xyz');

		expect(query.has('tag')).toBe(false);
		expect(query.get('tag')).toBeNull();
	});

	it('says whether a param is there', () => {
		const query = new UrlQuery('https://e.com/a?tag=xyz');

		expect(query.has('tag')).toBe(true);
		expect(query.has('api_key')).toBe(false);
	});

	it('deletes a param and keeps the others in order', () => {
		const query = new UrlQuery('https://e.com/a?x=1&api_key=abc&y=2');

		query.delete('api_key');

		expect(query.toString()).toBe('https://e.com/a?x=1&y=2');
	});

	it('drops the query when its last param is deleted', () => {
		const query = new UrlQuery('https://e.com/a?api_key=abc');

		query.delete('api_key');

		expect(query.toString()).toBe('https://e.com/a');
	});

	it('replaces the value of a param it already has, in place', () => {
		const query = new UrlQuery('https://e.com/a?maxWidth=256&tag=xyz');

		query.set('maxWidth', '512');

		expect(query.toString()).toBe('https://e.com/a?maxWidth=512&tag=xyz');
	});

	it('appends a param it does not have', () => {
		const query = new UrlQuery('https://e.com/a?tag=xyz');

		query.set('maxWidth', '512');

		expect(query.toString()).toBe('https://e.com/a?tag=xyz&maxWidth=512');
	});

	it('starts a query on a url without one', () => {
		const query = new UrlQuery('https://e.com/a');

		query.set('maxWidth', '512');

		expect(query.toString()).toBe('https://e.com/a?maxWidth=512');
	});

	it('encodes the value it sets', () => {
		const query = new UrlQuery('https://e.com/a');

		query.set('name', 'a b');

		expect(query.toString()).toBe('https://e.com/a?name=a%20b');
	});

	it('gives back an untouched url exactly as it came in', () => {
		const url = 'https://e.com/a?x=a%2Fb&tag=xyz';

		expect(new UrlQuery(url).toString()).toBe(url);
	});
});

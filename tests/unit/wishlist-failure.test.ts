import { describe, expect, it, vi } from 'vitest';
import { failure } from '../../src/lib/server/wishlist-api';
import { WishlistError } from '@nebulakit/commerce';
import { ApiError } from '../../src/lib/server/site-api';

const body = async (r: Response) => ({ status: r.status, body: await r.json() });

describe('wishlist failure mapping', () => {
	it('keeps the status and message of known errors', async () => {
		expect(await body(failure(new ApiError(409, 'taken')))).toEqual({
			status: 409,
			body: { error: 'taken' }
		});
		expect(
			(await body(failure(new ApiError(422, 'bad', ['x'])))).body
		).toEqual({ error: 'bad', details: ['x'] });
		expect((await body(failure(new WishlistError(404, 'gone')))).status).toBe(404);
	});

	it('passes through errors that carry an HTTP status', async () => {
		const err = Object.assign(new Error('slow down'), { status: 429 });
		expect(await body(failure(err))).toEqual({ status: 429, body: { error: 'slow down' } });
	});

	it('hides everything else behind a plain 500', async () => {
		const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
		const odd = Object.assign(new Error('secret detail'), { status: 99 });
		expect(await body(failure(odd))).toEqual({ status: 500, body: { error: 'Internal error' } });
		expect((await body(failure('boom'))).status).toBe(500);
		spy.mockRestore();
	});
});

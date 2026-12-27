/**
 * The contact form and its public API store a row and email the owner, so both
 * are limited per client address, with one allowance between them.
 */
import type { D1Database } from '@cloudflare/workers-types';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONTACT_LIMITS } from '../../src/lib/server/request-limit';
import { countContactFormSubmissions } from '../../src/lib/services/contact';
import { POST } from '../../src/routes/api/contact-form-submissions/+server';
import { actions } from '../../src/routes/contact/+page.server';
import { createSqliteD1 } from '../helpers/sqlite-d1';

const TEN_MINUTES = CONTACT_LIMITS[0].max;
const message = { name: 'Ada', email: 'ada@example.com', message: 'hello world' };

beforeEach(() => {
	// The middle of a window, so no run straddles a boundary.
	vi.useFakeTimers();
	vi.setSystemTime(new Date('2030-01-01T12:05:00Z'));
});
afterEach(() => vi.useRealTimers());

const from = (address: string) => ({ 'cf-connecting-ip': address });

function viaApi(db: D1Database, address: string, body: object = message) {
	return POST({
		request: new Request('http://x/api/contact-form-submissions', {
			method: 'POST',
			headers: from(address),
			body: JSON.stringify(body)
		}),
		platform: { env: { DB: db } }
	} as never) as Promise<Response>;
}

function viaForm(db: D1Database, address: string, fields: Record<string, string> = message) {
	const form = new FormData();
	for (const [key, value] of Object.entries(fields)) form.set(key, value);
	return actions.default({
		request: new Request('http://x/contact', {
			method: 'POST',
			headers: from(address),
			body: form
		}),
		platform: { env: { DB: db } }
	} as never) as Promise<{ success?: boolean; status?: number; data?: unknown }>;
}

describe('contact rate limit', () => {
	it('answers 429 with Retry-After from the API, and stores nothing more', async () => {
		const db = createSqliteD1();
		for (let i = 0; i < TEN_MINUTES; i++) expect((await viaApi(db, '1.1.1.1')).status).toBe(201);
		const refused = await viaApi(db, '1.1.1.1');
		expect(refused.status).toBe(429);
		expect(Number(refused.headers.get('Retry-After'))).toBeGreaterThan(0);
		expect(await countContactFormSubmissions(db)).toBe(TEN_MINUTES);
	});

	it('refuses on the page too, and hands the typed message back', async () => {
		const db = createSqliteD1();
		for (let i = 0; i < TEN_MINUTES; i++)
			expect(await viaForm(db, '1.1.1.1')).toMatchObject({ success: true });
		expect(await viaForm(db, '1.1.1.1')).toMatchObject({
			status: 429,
			data: { values: message }
		});
		expect(await countContactFormSubmissions(db)).toBe(TEN_MINUTES);
	});

	it('does not spend the allowance on a message that fails validation', async () => {
		const db = createSqliteD1();
		for (let i = 0; i < TEN_MINUTES * 2; i++)
			expect(await viaForm(db, '1.1.1.1', { ...message, email: 'no' })).toMatchObject({
				status: 400
			});
		expect(await viaForm(db, '1.1.1.1')).toMatchObject({ success: true });
	});

	it('property: each address gets its own allowance, shared by the page and the API', async () => {
		const send = fc.record({
			address: fc.constantFrom('1.1.1.1', '2.2.2.2'),
			api: fc.boolean()
		});
		await fc.assert(
			fc.asyncProperty(fc.array(send, { maxLength: 20 }), async (sends) => {
				const db = createSqliteD1();
				const tried = new Map<string, number>();
				for (const { address, api } of sends) {
					const n = (tried.get(address) ?? 0) + 1;
					tried.set(address, n);
					const accepted = api
						? (await viaApi(db, address)).status === 201
						: (await viaForm(db, address)).success === true;
					expect(accepted).toBe(n <= TEN_MINUTES);
				}
				const expected = [...tried.values()].reduce((sum, n) => sum + Math.min(n, TEN_MINUTES), 0);
				expect(await countContactFormSubmissions(db)).toBe(expected);
			}),
			{ numRuns: 25 }
		);
	});
});

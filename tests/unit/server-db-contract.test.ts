/**
 * sign-ins and subscribers against a driver that omits `meta` / `results`
 * (D1 bindings in other runtimes do), plus the retention/paging rules on the
 * real schema.
 */
import fc from 'fast-check';
import { beforeEach, describe, expect, it } from 'vitest';
import type { D1Database } from '@cloudflare/workers-types';
import { createSqliteD1 } from '../helpers/sqlite-d1';
import {
	clearSignIns,
	pruneSignIns,
	revokeSession,
	signInSummary
} from '../../src/lib/server/sign-ins';
import {
	byToken,
	countSubscribers,
	listSubscribers,
	newToken,
	subscribe,
	unsubscribe
} from '../../src/lib/server/subscribers';

/** A db whose every statement succeeds and returns nothing at all. */
const bare = {
	prepare: () => {
		const st: Record<string, unknown> = {};
		st.bind = () => st;
		st.run = async () => ({});
		st.all = async () => ({});
		st.first = async () => null;
		return st;
	}
} as unknown as D1Database;

describe('a driver with no meta or results', () => {
	it('sign-in helpers report zero changes instead of throwing', async () => {
		expect(await revokeSession(bare, 's')).toBe(false);
		expect(await pruneSignIns(bare)).toBe(0);
		expect(await clearSignIns(bare)).toBe(0);
		expect(await signInSummary(bare)).toEqual({
			last24h: { success: 0, failure: 0 },
			last7d: { success: 0, failure: 0 }
		});
	});

	it('subscriber helpers treat missing rows as empty', async () => {
		expect(await unsubscribe(bare, newToken())).toBe(false);
		expect(await listSubscribers(bare)).toEqual([]);
		expect(await countSubscribers(bare)).toEqual({ total: 0, active: 0 });
		expect(await byToken(bare, newToken())).toBeNull();
	});
});

describe('on the real schema', () => {
	let db: D1Database;
	beforeEach(() => {
		db = createSqliteD1();
	});

	it('pruneSignIns keeps at least one day whatever days it is given', async () => {
		await db
			.prepare(
				`INSERT INTO sign_in_events (id, success, method, created_at) VALUES ('old', 1, 'password', '2000-01-01T00:00:00Z'), ('new', 1, 'password', strftime('%Y-%m-%dT%H:%M:%SZ','now'))`
			)
			.run();
		await fc.assert(
			fc.asyncProperty(fc.integer({ min: -50, max: 0 }), async (days) => {
				await pruneSignIns(db, days);
				const old = await db
					.prepare("SELECT COUNT(*) AS n FROM sign_in_events WHERE id = 'old'")
					.first<{ n: number }>();
				expect(old!.n).toBe(0);
				const left = await db
					.prepare('SELECT COUNT(*) AS n FROM sign_in_events')
					.first<{ n: number }>();
				// the fresh row (if the insert matched the schema) always survives a 1-day floor
				const fresh = await db
					.prepare("SELECT COUNT(*) AS n FROM sign_in_events WHERE id = 'new'")
					.first<{ n: number }>();
				expect(left!.n).toBe(fresh!.n);
			}),
			{ numRuns: 10 }
		);
	});

	it('subscribe is idempotent, unsubscribe is sticky, and paging is a total order', async () => {
		for (let i = 0; i < 5; i++) {
			expect((await subscribe(db, { email: `p${i}@x.co`, name: null, source: null })).added).toBe(
				true
			);
		}
		expect((await subscribe(db, { email: 'p0@x.co', name: null, source: null })).added).toBe(false);
		const all = await listSubscribers(db, { withToken: true });
		expect(all).toHaveLength(5);
		const pages = [
			...(await listSubscribers(db, { limit: 2, offset: 0 })),
			...(await listSubscribers(db, { limit: 2, offset: 2 })),
			...(await listSubscribers(db, { limit: 2, offset: 4 }))
		];
		expect(pages.map((s) => s.id)).toEqual(all.map((s) => s.id));
		expect(all.every((s) => typeof s.token === 'string')).toBe(true);
		expect((await listSubscribers(db))[0]).not.toHaveProperty('token');

		const t = all[0].token!;
		expect(await unsubscribe(db, t)).toBe(true);
		const first = (await byToken(db, t))!.unsubscribedAt;
		expect(first).toBeTruthy();
		expect(await unsubscribe(db, t)).toBe(true);
		expect((await byToken(db, t))!.unsubscribedAt).toBe(first);
		expect(await countSubscribers(db)).toEqual({ total: 5, active: 4 });
		expect(await unsubscribe(db, 'not-a-token')).toBe(false);
	});
});

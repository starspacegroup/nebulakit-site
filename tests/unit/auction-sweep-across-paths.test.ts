import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import type { D1Database } from '@cloudflare/workers-types';
import { createSqliteD1 } from '../helpers/sqlite-d1';
import { createAuction, createProduct, placeAuctionBid } from '@nebulakit/commerce';
import { load as listLoad } from '../../src/routes/auctions/+page.server';
import { SETTLE_AUCTIONS_JOB } from '../../src/lib/server/scheduler/jobs/settle-auctions';

const HOUR = 3600_000;

/** Every email that really left, as `subject-recipient` pairs seen by the provider. */
let sent: { to: string; subject: string }[] = [];

beforeEach(() => {
	sent = [];
	// The losing sweeper's claim is refused and logged; that is the guard working.
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
		const body = JSON.parse(init.body);
		sent.push({ to: body.to[0], subject: body.subject });
		return new Response(JSON.stringify({ id: 'p' }), { status: 200 });
	});
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

/** The same database, with each call held back a chosen number of ticks, to vary who gets there first. */
function jittered(db: D1Database, delays: number[]): D1Database {
	let call = 0;
	const wait = async () => {
		for (let n = delays[call++ % delays.length]; n > 0; n--) await Promise.resolve();
	};
	const statement = (raw: any): any => ({
		raw,
		bind: (...args: unknown[]) => statement(raw.bind(...args)),
		first: async (column?: string) => (await wait(), raw.first(column)),
		all: async () => (await wait(), raw.all()),
		run: async () => (await wait(), raw.run())
	});
	return {
		prepare: (sql: string) => statement(db.prepare(sql)),
		batch: async (all: any[]) => (await wait(), db.batch(all.map((s) => s.raw)))
	} as unknown as D1Database;
}

const envFor = (db: D1Database) => ({
	DB: db,
	RESEND_API_KEY: 'k',
	EMAIL_FROM: 'shop@x.test',
	COMMERCE_TAX_RATE_PERCENT: '10'
});

const list = (db: D1Database) =>
	listLoad({ locals: {}, platform: { env: envFor(db) } } as never) as Promise<unknown>;

const job = (db: D1Database) =>
	SETTLE_AUCTIONS_JOB.run({
		db,
		env: envFor(db),
		now: Math.floor(Date.now() / 1000),
		signal: new AbortController().signal,
		params: new URLSearchParams()
	} as never);

/** `count` auctions, each with its own leader and its time just run out. */
async function ended(count: number) {
	const db = createSqliteD1();
	const product = await createProduct(db, {
		slug: 'mug',
		name: 'Blue mug',
		priceCents: 5000,
		type: 'digital'
	});
	for (let i = 0; i < count; i++) {
		const auction = await createAuction(db, {
			slug: `mug-${i}`,
			productId: product.id,
			title: `Mug ${i}`,
			startingCents: 1000,
			startsAt: new Date(Date.now() - 3 * HOUR).toISOString(),
			endsAt: new Date(Date.now() + HOUR).toISOString(),
			payWithinHours: 72
		});
		await placeAuctionBid(db, auction.id, { id: `u-${i}`, email: `u${i}@x.test` }, 2000);
	}
	await db
		.prepare('UPDATE commerce_auctions SET ends_at = ?')
		.bind(new Date(Date.now() - HOUR).toISOString())
		.run();
	return db;
}

const deadline = (db: D1Database, fromNowMs: number) =>
	db
		.prepare('UPDATE commerce_auctions SET pay_due_at = ?')
		.bind(new Date(Date.now() + fromNowMs).toISOString())
		.run();

async function liveOrders(db: D1Database) {
	const rows = await db
		.prepare("SELECT email FROM commerce_orders WHERE status != 'cancelled' ORDER BY email")
		.all<{ email: string }>();
	return rows.results.map((r) => r.email);
}

/** The list and the job, in either order, overlapping or one after the other. */
const meeting = fc.record({
	listFirst: fc.boolean(),
	overlap: fc.boolean(),
	listDelays: fc.array(fc.integer({ min: 0, max: 12 }), { minLength: 1, maxLength: 24 }),
	jobDelays: fc.array(fc.integer({ min: 0, max: 12 }), { minLength: 1, maxLength: 24 })
});
type Meeting = typeof meeting extends fc.Arbitrary<infer T> ? T : never;

async function both(db: D1Database, how: Meeting) {
	const runs = [() => list(jittered(db, how.listDelays)), () => job(jittered(db, how.jobDelays))];
	if (!how.listFirst) runs.reverse();
	if (how.overlap) await Promise.all(runs.map((run) => run()));
	else for (const run of runs) await run();
}

const recipients = () => sent.map((m) => m.to).sort();

/** The same database, dead from the moment an order is attached to its auction: a sweep cut off there. */
function cutAfterOrder(db: D1Database): D1Database {
	let dead = false;
	const guard = () => {
		if (dead) throw new Error('cut off');
	};
	const statement = (raw: any, sql: string): any => ({
		raw,
		bind: (...args: unknown[]) => statement(raw.bind(...args), sql),
		first: async (column?: string) => (guard(), raw.first(column)),
		all: async () => (guard(), raw.all()),
		run: async () => {
			guard();
			const result = await raw.run();
			if (sql.includes('SET order_id')) dead = true;
			return result;
		}
	});
	return {
		prepare: (sql: string) => statement(db.prepare(sql), sql),
		batch: async (all: any[]) => (guard(), db.batch(all.map((s) => s.raw)))
	} as unknown as D1Database;
}

/** Let the pause between two tries of a refused email pass. */
const pausePasses = (db: D1Database) =>
	db.prepare("UPDATE email_log SET created_at = datetime(created_at, '-1 hour')").run();

const sweepers = { list, job };
const orders: ['list' | 'job', 'list' | 'job'][] = [
	['list', 'job'],
	['job', 'list']
];
const winner = ['u0@x.test'];

/** Everything the provider is asked to send is refused. */
const refuseAll = () => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
	vi.stubGlobal('fetch', async () => new Response('down', { status: 500 }));
};

describe('the auction list and the scheduled job meeting on the same auctions', () => {
	it('bill and tell each winner, remind them, and lapse them exactly once', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.integer({ min: 1, max: 3 }),
				meeting,
				meeting,
				meeting,
				async (count, closing, reminding, lapsing) => {
					const winners = Array.from({ length: count }, (_, i) => `u${i}@x.test`);
					const db = await ended(count);

					sent = [];
					await both(db, closing);
					expect(recipients()).toEqual(winners);
					expect(await liveOrders(db)).toEqual(winners);

					sent = [];
					await deadline(db, HOUR);
					await both(db, reminding);
					expect(recipients()).toEqual(winners);

					sent = [];
					await deadline(db, -HOUR);
					await both(db, lapsing);
					expect(recipients()).toEqual(winners);
					expect(await liveOrders(db)).toEqual([]);
				}
			),
			{ numRuns: 40 }
		);
	}, 60_000);

	it.each(orders)(
		'%s is cut off after making the order: %s still tells the winner, once',
		async (first, second) => {
			const db = await ended(1);
			await expect(sweepers[first](cutAfterOrder(db))).rejects.toThrow('cut off');
			expect(await liveOrders(db)).toEqual(winner);
			expect(recipients()).toEqual([]);

			for (const sweeper of [second, first, second]) await sweepers[sweeper](db);
			expect(recipients()).toEqual(winner);
			expect(await liveOrders(db)).toEqual(winner);
		}
	);

	it.each(orders)(
		'the provider refuses the email from %s: %s still tells the winner, once',
		async (first, second) => {
			const db = await ended(1);
			const working = globalThis.fetch;
			refuseAll();
			await sweepers[first](db);
			vi.stubGlobal('fetch', working);
			// Not at once: a page view must not hammer a provider that is down.
			await sweepers[second](db);
			expect(recipients()).toEqual([]);

			await pausePasses(db);
			for (const sweeper of [second, first, second]) await sweepers[sweeper](db);
			expect(recipients()).toEqual(winner);
			expect(await liveOrders(db)).toEqual(winner);
		}
	);

	it('stops trying an email that is always refused', async () => {
		const db = await ended(1);
		refuseAll();
		for (let n = 0; n < 15; n++) {
			await job(db);
			await pausePasses(db);
		}
		const tries = await db.prepare('SELECT COUNT(*) AS n FROM email_log').first<number>('n');
		expect(tries).toBe(10);
	});
});

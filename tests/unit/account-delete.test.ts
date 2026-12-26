/**
 * Account deletion against the real migrations: it must remove everything that names the person,
 * touch nobody else, and change nothing while they have an unfinished auction.
 */
import type { D1Database } from '@cloudflare/workers-types';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { createSqliteD1 } from '../helpers/sqlite-d1';
import { eraseAccount } from '../../src/lib/services/account-delete';
import { DELETE } from '../../src/routes/api/auth/account/+server';

vi.mock('$lib/utils/passwords', () => ({
	verifyPassword: async (password: string) => password === 'right-password'
}));

const TABLES = [
	'users',
	'sessions',
	'chat_messages',
	'wishlists',
	'wishlist_addresses',
	'sign_in_events',
	'commerce_auctions',
	'commerce_auction_bids'
];

type Standing = 'none' | 'leading' | 'won-unpaid' | 'won-paid' | 'outbid';

async function addPerson(db: D1Database, id: string, standing: Standing, password = false) {
	const run = (sql: string, ...values: unknown[]) =>
		db
			.prepare(sql)
			.bind(...values)
			.run();
	const email = `${id}@x.test`;
	await run(
		'INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)',
		id,
		email,
		password ? 'hash' : null
	);
	await run(
		"INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, '2999-01-01')",
		`s-${id}`,
		id
	);
	await run(
		"INSERT INTO chat_messages (id, user_id, role, content) VALUES (?, ?, 'user', 'hi')",
		`m-${id}`,
		id
	);
	await run(
		"INSERT INTO wishlist_addresses (id, owner_id, sealed, country) VALUES (?, ?, 'x', 'US')",
		`a-${id}`,
		id
	);
	await run(
		"INSERT INTO wishlists (id, owner_id, title, share_token, address_id) VALUES (?, ?, 't', ?, ?)",
		`w-${id}`,
		id,
		`t-${id}`,
		`a-${id}`
	);
	await run(
		"INSERT INTO sign_in_events (id, user_id, method, success) VALUES (?, ?, 'password', 1)",
		`e-${id}`,
		id
	);
	if (standing === 'none') return;

	const won = standing === 'won-paid' || standing === 'won-unpaid';
	await run(
		"INSERT INTO commerce_products (id, slug, name, price_cents) VALUES (?, ?, 'p', 100)",
		`p-${id}`,
		`p-${id}`
	);
	if (won) {
		await run(
			`INSERT INTO commerce_orders (id, email, status, total_cents, subtotal_cents)
			 VALUES (?, ?, ?, 100, 100)`,
			`o-${id}`,
			email,
			standing === 'won-paid' ? 'paid' : 'pending'
		);
	}
	const leads = standing !== 'outbid';
	await run(
		`INSERT INTO commerce_auctions
		   (id, slug, product_id, title, starting_cents, starts_at, ends_at, status,
		    leader_id, leader_email, winner_id, winner_email, order_id)
		 VALUES (?, ?, ?, 't', 1, '2000-01-01', '2999-01-01', ?, ?, ?, ?, ?, ?)`,
		`c-${id}`,
		`c-${id}`,
		`p-${id}`,
		won ? 'sold' : 'open',
		leads ? id : null,
		leads ? email : null,
		won ? id : null,
		won ? email : null,
		won ? `o-${id}` : null
	);
	await run(
		`INSERT INTO commerce_auction_bids
		   (id, auction_id, bidder_id, bidder_email, max_cents, price_after_cents)
		 VALUES (?, ?, ?, ?, 5, 5)`,
		`b-${id}`,
		`c-${id}`,
		id,
		email
	);
}

async function rows(db: D1Database): Promise<string[]> {
	const all: string[] = [];
	for (const table of TABLES) {
		const { results } = await db.prepare(`SELECT * FROM ${table}`).all();
		for (const row of results) all.push(`${table} ${JSON.stringify(row)}`);
	}
	return all.sort();
}

/** Whether a stored row names this person (ids here are `u0`, `u1`, …). */
const names = (row: string, id: string) =>
	row.includes(`"${id}"`) || row.includes(`"${id}@x.test"`);

const standings = fc.constantFrom<Standing>('none', 'leading', 'won-unpaid', 'won-paid', 'outbid');

describe('eraseAccount', () => {
	it('removes every trace of one person and nothing of anyone else, or changes nothing', async () => {
		await fc.assert(
			fc.asyncProperty(standings, standings, async (mine, theirs) => {
				const db = createSqliteD1();
				await addPerson(db, 'u0', mine);
				await addPerson(db, 'u1', theirs);
				const before = await rows(db);

				const done = await eraseAccount(db, 'u0', { unlessInAuction: true });
				const after = await rows(db);

				expect(done).toBe(mine !== 'leading' && mine !== 'won-unpaid');
				if (!done) {
					expect(after).toEqual(before);
					return;
				}
				expect(
					after.filter((row) => names(row, 'u0') && !row.startsWith('commerce_orders'))
				).toEqual([]);
				expect(after.filter((row) => names(row, 'u1'))).toEqual(
					before.filter((row) => names(row, 'u1'))
				);
			}),
			{ numRuns: 40 }
		);
	});

	it.each(['leading', 'won-unpaid'] as Standing[])(
		'for an admin, deletes a %s account and leaves the auction payable',
		async (standing) => {
			const db = createSqliteD1();
			await addPerson(db, 'u0', standing);

			expect(await eraseAccount(db, 'u0')).toBe(true);

			expect(await db.prepare('SELECT id FROM users').first()).toBeNull();
			expect(await db.prepare('SELECT leader_email FROM commerce_auctions').first()).toEqual({
				leader_email: 'u0@x.test'
			});
		}
	);
});

function memoryKv() {
	const store = new Map<string, string>();
	return {
		get: async (key: string) => store.get(key) ?? null,
		put: async (key: string, value: string) => void store.set(key, value),
		delete: async (key: string) => void store.delete(key)
	};
}

async function call(
	db: D1Database,
	body: unknown,
	user: Record<string, unknown> | null = { id: 'u0' },
	kv = memoryKv()
) {
	const cookies = { delete: vi.fn() };
	try {
		const response = await DELETE({
			cookies,
			locals: { user },
			platform: { env: { DB: db, KV: kv } },
			request: new Request('http://localhost/api/auth/account', {
				method: 'DELETE',
				body: JSON.stringify(body)
			})
		} as any);
		return { status: response.status, cookies };
	} catch (e) {
		return { status: (e as { status: number }).status, cookies };
	}
}

const exists = async (db: D1Database) =>
	Boolean(await db.prepare("SELECT id FROM users WHERE id = 'u0'").first());

describe('DELETE /api/auth/account', () => {
	it('deletes the account and ends the session', async () => {
		const db = createSqliteD1();
		await addPerson(db, 'u0', 'none');

		const { status, cookies } = await call(db, { confirm: 'DELETE' });

		expect(status).toBe(200);
		expect(cookies.delete).toHaveBeenCalledWith('session', { path: '/' });
		expect(await exists(db)).toBe(false);
	});

	it.each([
		['nobody signed in', { confirm: 'DELETE' }, null, 401],
		['the owner', { confirm: 'DELETE' }, { id: 'u0', isOwner: true }, 403],
		['an impersonator', { confirm: 'DELETE' }, { id: 'u0', impersonator: { id: 'adm' } }, 403],
		['no confirmation', {}, { id: 'u0' }, 400],
		['an unknown account', { confirm: 'DELETE' }, { id: 'ghost' }, 404]
	])('refuses %s', async (_name, body, user, expected) => {
		const db = createSqliteD1();
		await addPerson(db, 'u0', 'none');

		expect((await call(db, body, user)).status).toBe(expected);
		expect(await exists(db)).toBe(true);
	});

	it('asks an account with a password for it, and limits guesses', async () => {
		const db = createSqliteD1();
		await addPerson(db, 'u0', 'none', true);
		const kv = memoryKv();
		const guess = (password?: string) =>
			call(db, { confirm: 'DELETE', password }, { id: 'u0' }, kv).then((r) => r.status);

		expect(await guess()).toBe(400);
		const statuses = [];
		for (let i = 0; i < 20; i++) statuses.push(await guess('wrong'));
		expect(statuses[0]).toBe(403);
		expect(statuses.at(-1)).toBe(429);
		expect(await guess('right-password')).toBe(429);
		expect(await exists(db)).toBe(true);
	});

	it('deletes with the right password', async () => {
		const db = createSqliteD1();
		await addPerson(db, 'u0', 'none', true);

		expect((await call(db, { confirm: 'DELETE', password: 'right-password' })).status).toBe(200);
		expect(await exists(db)).toBe(false);
	});

	it('refuses while an auction is unfinished', async () => {
		const db = createSqliteD1();
		await addPerson(db, 'u0', 'leading');

		expect((await call(db, { confirm: 'DELETE' })).status).toBe(409);
		expect(await exists(db)).toBe(true);
	});
});

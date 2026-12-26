import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { D1Database } from '@cloudflare/workers-types';
import { mergeAccounts } from '../../src/lib/services/account-merge';
import { createSqliteD1 } from '../helpers/sqlite-d1';

/**
 * These columns name a user without a foreign key, so deleting the merged account
 * neither cascades nor fails: whatever the merge does not move is lost.
 */
const MOVED = [
	'wishlist_addresses.owner_id',
	'wishlists.owner_id',
	'commerce_auctions.leader_id',
	'commerce_auctions.winner_id',
	'commerce_auction_bids.bidder_id'
];

type Who = 'src' | 'dst' | 'other';
const who = fc.constantFrom<Who>('src', 'dst', 'other');

async function seedUsers(db: D1Database) {
	await db
		.prepare(
			"INSERT INTO users (id, email, name) VALUES ('src','s@x.test','S'),('dst','d@x.test','D'),('other','o@x.test','O')"
		)
		.run();
	await db
		.prepare("INSERT INTO commerce_products (id, slug, name, price_cents) VALUES ('p','p','P',100)")
		.run();
}

async function column(db: D1Database, ref: string): Promise<string[]> {
	const [table, name] = ref.split('.');
	const { results } = await db
		.prepare(`SELECT ${name} AS v FROM ${table} ORDER BY id`)
		.all<{ v: string }>();
	return results.map((r) => r.v);
}

describe('mergeAccounts keeps what the merged account owned', () => {
	it('moves exactly the source rows to the target and leaves everyone else alone', async () => {
		await fc.assert(
			fc.asyncProperty(fc.array(who, { minLength: 1, maxLength: 6 }), async (owners) => {
				const db = createSqliteD1();
				await seedUsers(db);
				for (const [i, owner] of owners.entries()) {
					await db
						.prepare(
							"INSERT INTO wishlist_addresses (id, owner_id, sealed, country) VALUES (?, ?, 'x', 'US')"
						)
						.bind(`a${i}`, owner)
						.run();
					await db
						.prepare(
							"INSERT INTO wishlists (id, owner_id, title, share_token, address_id) VALUES (?, ?, 'T', ?, ?)"
						)
						.bind(`w${i}`, owner, `token${i}`, `a${i}`)
						.run();
					await db
						.prepare(
							`INSERT INTO commerce_auctions (id, slug, product_id, title, starting_cents, starts_at, ends_at, leader_id, winner_id)
							 VALUES (?, ?, 'p', 'T', 1, '2000-01-01', '2999-01-01', ?, ?)`
						)
						.bind(`c${i}`, `c${i}`, owner, owner)
						.run();
					await db
						.prepare(
							"INSERT INTO commerce_auction_bids (id, auction_id, bidder_id, bidder_email, max_cents, price_after_cents) VALUES (?, ?, ?, 'e', 1, 1)"
						)
						.bind(`b${i}`, `c${i}`, owner)
						.run();
				}

				await mergeAccounts(db, 'src', 'dst');

				const expected = owners.map((o) => (o === 'src' ? 'dst' : o));
				for (const ref of MOVED) expect(await column(db, ref), ref).toEqual(expected);
			}),
			{ numRuns: 25 }
		);
	});

	// A bid in flight holds the version it read; without a bump it could write the
	// deleted account back as the leader.
	it('bumps the version of an auction it moves, and of no other', async () => {
		const db = createSqliteD1();
		await seedUsers(db);
		for (const owner of ['src', 'other']) {
			await db
				.prepare(
					`INSERT INTO commerce_auctions (id, slug, product_id, title, starting_cents, starts_at, ends_at, leader_id)
					 VALUES (?, ?, 'p', 'T', 1, '2000-01-01', '2999-01-01', ?)`
				)
				.bind(owner, owner, owner)
				.run();
		}

		await mergeAccounts(db, 'src', 'dst');

		const { results } = await db
			.prepare('SELECT id, version FROM commerce_auctions ORDER BY id')
			.all();
		expect(results).toEqual([
			{ id: 'other', version: 0 },
			{ id: 'src', version: 1 }
		]);
	});

	// A new table that names a user has to be put in one of these lists on purpose.
	it('has a decision for every column that names a user', async () => {
		const decided = [
			...MOVED,
			// Moved by the merge; covered in the other merge suites.
			'oauth_accounts.user_id',
			'chat_messages.user_id',
			'content_items.author_id',
			'user_login_aliases.user_id',
			'user_permissions.user_id',
			// Ends with the merged account, by design.
			'sessions.user_id',
			'password_reset_tokens.user_id',
			'oauth_transactions.user_id',
			// History: records who did it at the time.
			'admin_actions.actor_id',
			'sign_in_events.user_id',
			'user_permissions.granted_by',
			'content_items.resolution_resolved_by',
			'api_keys.created_by',
			'status_incidents.created_by',
			'status_incident_updates.created_by'
		];
		const db = createSqliteD1();
		const { results } = await db
			.prepare(
				`SELECT m.name || '.' || c.name AS ref FROM sqlite_master m, pragma_table_info(m.name) c
				 WHERE m.type = 'table'`
			)
			.all<{ ref: string }>();
		const namesUser = /\.((user|owner|leader|winner|bidder|author|actor|buyer)_id|\w+_by)$/;
		const undecided = results
			.map((r) => r.ref)
			.filter((ref) => namesUser.test(ref) && !decided.includes(ref));
		expect(undecided).toEqual([]);
	});
});

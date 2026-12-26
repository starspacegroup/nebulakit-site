/**
 * Account deletion (docs/ACCOUNT_DELETION.md), used by the person themselves and by an admin.
 *
 * The `users` row takes sessions, linked sign-ins, login aliases, permissions, reset links and chat
 * messages with it (ON DELETE CASCADE). Everything else here names its user without a foreign key,
 * so it is removed or made anonymous by hand. Orders are business records and stay.
 */
import type { D1Database } from '@cloudflare/workers-types';

/**
 * An auction this account still has to see through: it leads one that is not settled, or it won one
 * that is not paid. Binds the user id twice.
 */
const UNFINISHED_AUCTION = `SELECT 1 FROM commerce_auctions a
	LEFT JOIN commerce_orders o ON o.id = a.order_id
	WHERE (a.status = 'open' AND a.leader_id = ?)
	   OR (a.status = 'sold' AND a.winner_id = ? AND (o.status IS NULL OR o.status = 'pending'))`;

/**
 * Delete one account in a single batch.
 *
 * With `unlessInAuction` nothing at all changes, and the answer is false, while the account has an
 * unfinished auction. The condition is part of every statement, so a bid cannot slip in between a
 * check and the delete. Without it (an admin removing an account) the delete goes ahead, and the
 * unfinished auction keeps what it needs to be settled and paid.
 */
export async function eraseAccount(
	db: D1Database,
	userId: string,
	{ unlessInAuction = false }: { unlessInAuction?: boolean } = {}
): Promise<boolean> {
	// One stand-in per deleted account: its bids still read as one bidder, and name nobody.
	const nobody = `deleted:${crypto.randomUUID()}`;

	const guarded = (sql: string, ...values: string[]) =>
		unlessInAuction
			? db.prepare(`${sql} AND NOT EXISTS (${UNFINISHED_AUCTION})`).bind(...values, userId, userId)
			: db.prepare(sql).bind(...values);

	const results = await db.batch([
		// Lists take their items, and so their share links, with them.
		guarded('DELETE FROM wishlists WHERE owner_id = ?', userId),
		guarded('DELETE FROM wishlist_addresses WHERE owner_id = ?', userId),
		guarded('DELETE FROM sign_in_events WHERE user_id = ?', userId),
		guarded('DELETE FROM oauth_transactions WHERE user_id = ?', userId),
		guarded(
			`UPDATE commerce_auction_bids SET bidder_id = ?, bidder_email = ''
			 WHERE bidder_id = ? AND auction_id NOT IN
			   (SELECT id FROM commerce_auctions WHERE status = 'open' AND leader_id = ?)`,
			nobody,
			userId,
			userId
		),
		guarded(
			`UPDATE commerce_auctions SET leader_id = ?, leader_email = ''
			 WHERE leader_id = ? AND status <> 'open'
			   AND NOT (status = 'sold' AND COALESCE(
			     (SELECT status FROM commerce_orders WHERE id = order_id), 'pending') = 'pending')`,
			nobody,
			userId
		),
		guarded(
			`UPDATE commerce_auctions SET winner_id = ?, winner_email = ''
			 WHERE winner_id = ? AND NOT (status = 'sold' AND COALESCE(
			   (SELECT status FROM commerce_orders WHERE id = order_id), 'pending') = 'pending')`,
			nobody,
			userId
		),
		guarded('DELETE FROM users WHERE id = ?', userId)
	]);

	return (results[results.length - 1].meta?.changes ?? 0) > 0;
}

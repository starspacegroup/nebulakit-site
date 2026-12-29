import type { D1Database } from '@cloudflare/workers-types';
import {
	ensureAuctionOrder,
	getAuction,
	getOrder,
	settleDueAuctions,
	type Auction,
	type Order,
	type OrderPricing,
	type SettleReport
} from '@nebulakit/commerce';
import { mailLapsed, mailReminder, mailWinner, type Mailer } from './auction-emails';
import { auctionPricing } from './auction-pricing';
import type { CommerceEnv } from './site-info';

/**
 * Winners with an unpaid order and no win email: the sweep that made the order
 * was cut off before it sent one (a visitor who left the page), or the provider
 * refused it. A refused email waits 10 minutes between tries and gets 10, so page
 * views never hammer a provider that is down. `skipped` (email not set up) counts
 * as done, and a sale older than 3 days is left alone: that news is too late.
 */
async function untoldWinners(db: D1Database, limit: number): Promise<string[]> {
	const rows = await db
		.prepare(
			`SELECT a.id FROM commerce_auctions a JOIN commerce_orders o ON o.id = a.order_id
			 WHERE a.status = 'sold' AND o.status = 'pending'
			   AND a.settled_at > datetime('now', '-3 days')
			   AND NOT EXISTS (
			     SELECT 1 FROM email_log e
			     WHERE e.related_type = 'auction' AND e.related_id = a.id AND e.template = 'auction-won'
			       AND (e.status <> 'failed' OR e.created_at > datetime('now', '-10 minutes')))
			   AND (
			     SELECT COUNT(*) FROM email_log e
			     WHERE e.related_type = 'auction' AND e.related_id = a.id AND e.template = 'auction-won') < 10
			 ORDER BY a.settled_at LIMIT ?`
		)
		.bind(limit)
		.all<{ id: string }>();
	return rows.results.map((row) => row.id);
}

/**
 * The whole sweep: close what has ended, make the orders, lapse the unpaid, and
 * send the emails for each step. Each step happens once, so whoever runs it owns
 * the pricing and the mail: the scheduled job and the auction list both call
 * this, never `settleDueAuctions` alone. The win email does not depend on being
 * the sweep that made the order: any later one sends it if it never went out.
 */
export async function sweepAuctions(
	db: D1Database,
	env: CommerceEnv,
	mail: Mailer,
	options: { now?: number; limit?: number } = {}
): Promise<SettleReport> {
	const report = await settleDueAuctions(db, { ...options, pricing: auctionPricing(env) });
	const untold = await untoldWinners(db, options.limit ?? 100);
	for (const id of new Set([...report.ordered, ...untold])) {
		const auction = await getAuction(db, id);
		const order = auction?.orderId ? await getOrder(db, auction.orderId) : null;
		if (auction && order) await mailWinner(mail, auction, order);
	}
	for (const id of report.reminderIds) {
		const auction = await getAuction(db, id);
		if (auction) await mailReminder(mail, db, auction);
	}
	for (const id of report.lapsedIds) {
		const auction = await getAuction(db, id);
		if (auction) await mailLapsed(mail, auction);
	}
	return report;
}

/**
 * A sold auction gets its order and its winner gets told. Safe to call from
 * every place a sale can first be noticed (buy now, the winner opening the
 * page, an admin ending it, the sweep): the order is made once and the email is
 * once-only, so whichever gets there first does the work and the rest do nothing.
 */
export async function settleSale(
	db: D1Database,
	mail: Mailer,
	auctionId: string,
	pricing: OrderPricing
): Promise<{ auction: Auction; order: Order | null }> {
	const before = await getAuction(db, auctionId);
	const result = await ensureAuctionOrder(db, auctionId, pricing);
	if (result.order && result.auction.status === 'sold') {
		// Told only when the order is new, so a page view never re-sends and never logs a skip.
		if (before && !before.orderId) await mailWinner(mail, result.auction, result.order);
	}
	return result;
}

import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { createSqliteD1 } from '../helpers/sqlite-d1';
import {
	createAuction,
	createProduct,
	getAuction,
	getOrder,
	placeAuctionBid
} from '@nebulakit/commerce';
import { load as listLoad } from '../../src/routes/auctions/+page.server';
import { SETTLE_AUCTIONS_JOB } from '../../src/lib/server/scheduler/jobs/settle-auctions';

const HOUR = 3600_000;

interface Sale {
	finalMax: number;
	taxPercent: number;
	shippingCents: number;
	physical: boolean;
	stripe: boolean;
}

/** An auction with a leader whose time has just run out, then noticed by one of the two sweepers. */
async function settle(sale: Sale, by: 'list' | 'job') {
	const db = createSqliteD1();
	const now = Date.now();
	const product = await createProduct(db, {
		slug: 'mug',
		name: 'Blue mug',
		priceCents: 5000,
		type: sale.physical ? 'physical' : 'digital'
	});
	const auction = await createAuction(db, {
		slug: 'mug-auction',
		productId: product.id,
		startingCents: 1000,
		startsAt: new Date(now - 3 * HOUR).toISOString(),
		endsAt: new Date(now + HOUR).toISOString(),
		payWithinHours: 72
	});
	await placeAuctionBid(db, auction.id, { id: 'u-amy', email: 'amy@x.test' }, sale.finalMax);
	await db
		.prepare('UPDATE commerce_auctions SET ends_at = ? WHERE id = ?')
		.bind(new Date(now - HOUR).toISOString(), auction.id)
		.run();

	const env = {
		DB: db,
		COMMERCE_TAX_RATE_PERCENT: String(sale.taxPercent),
		COMMERCE_FLAT_SHIPPING_CENTS: String(sale.shippingCents),
		...(sale.stripe ? { STRIPE_SECRET_KEY: 'sk_test_x' } : {})
	};
	const visit = () => listLoad({ locals: {}, platform: { env } } as never);
	if (by === 'list') await visit();
	else {
		await SETTLE_AUCTIONS_JOB.run({
			db,
			env,
			now: Math.floor(now / 1000),
			signal: new AbortController().signal,
			params: new URLSearchParams()
		} as never);
	}
	// Later visits must not bill or tell anybody a second time.
	await visit();

	const sold = (await getAuction(db, auction.id))!;
	const order = (await getOrder(db, sold.orderId!))!;
	const mail = await db
		.prepare('SELECT template, to_address FROM email_log ORDER BY template')
		.all<Record<string, string>>();
	return {
		order: {
			subtotalCents: order.subtotalCents,
			taxCents: order.taxCents,
			shippingCents: order.shippingCents,
			totalCents: order.totalCents,
			paymentProvider: order.paymentProvider
		},
		mail: mail.results
	};
}

describe('the auction list closing an ended auction', () => {
	it('bills and tells the winner exactly as the scheduled job does', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.record({
					finalMax: fc.integer({ min: 1000, max: 1_000_000 }),
					taxPercent: fc.integer({ min: 0, max: 25 }),
					shippingCents: fc.integer({ min: 0, max: 5000 }),
					physical: fc.boolean(),
					stripe: fc.boolean()
				}),
				async (sale) => {
					const listed = await settle(sale, 'list');
					expect(listed).toEqual(await settle(sale, 'job'));
					expect(listed.mail).toEqual([{ template: 'auction-won', to_address: 'amy@x.test' }]);
				}
			),
			{ numRuns: 20 }
		);
	});

	it('charges the site’s tax and shipping', async () => {
		const { order } = await settle(
			{ finalMax: 5000, taxPercent: 10, shippingCents: 700, physical: true, stripe: true },
			'list'
		);
		expect(order).toEqual({
			subtotalCents: 1000,
			taxCents: 100,
			shippingCents: 700,
			totalCents: 1800,
			paymentProvider: 'stripe'
		});
	});
});

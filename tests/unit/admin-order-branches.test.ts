import '../helpers/server-response';
import { describe, expect, it } from 'vitest';
import type { D1Database } from '@cloudflare/workers-types';
import { createOrder, createProduct, priceCart } from '@nebulakit/commerce';
import { createSqliteD1 } from '../helpers/sqlite-d1';
import { load as listLoad } from '../../src/routes/admin/orders/+page.server';
import { actions, load } from '../../src/routes/admin/orders/[id]/+page.server';

const shopAdmin = { isAdmin: true, permissions: ['shop'] } as never;
const owner = { isOwner: true } as never;

type Extra = Partial<Parameters<typeof createOrder>[2]>;

async function seed(db: D1Database, extra: Extra = {}) {
	const shirt = await createProduct(db, {
		slug: 'shirt',
		name: 'Shirt',
		priceCents: 2000,
		type: 'physical'
	});
	const cart = await priceCart([{ productId: shirt.id, quantity: 1 }], async () => shirt);
	return createOrder(db, cart, {
		email: 'grace@example.com',
		shippingAddress: null,
		paymentProvider: 'manual',
		...extra
	});
}

/** A wishlist owned by `user-1`, with the order recorded as a gift from it. */
async function makeGift(db: D1Database, orderId: string, ownerEmail: string | null) {
	if (ownerEmail) {
		await db
			.prepare('INSERT INTO users (id, email) VALUES (?, ?)')
			.bind('user-1', ownerEmail)
			.run();
	}
	await db.batch([
		db
			.prepare('INSERT INTO wishlists (id, owner_id, title, share_token) VALUES (?, ?, ?, ?)')
			.bind('list-1', 'user-1', 'Birthday', 'token-1'),
		db
			.prepare('INSERT INTO wishlist_orders (order_id, wishlist_id) VALUES (?, ?)')
			.bind(orderId, 'list-1')
	]);
}

type Detail = {
	order: {
		isGift: boolean;
		digitalGiftTo: string | null;
		address: { name: string; lines: string } | null;
		regional: { percent: number; base: string; countries: string } | null;
		stripeUrl: string | null;
	};
};

const view = (db: D1Database | undefined, id: string, user: unknown = shopAdmin, reveal = false) =>
	load({
		params: { id },
		locals: { user },
		platform: { env: { DB: db } },
		cookies: { get: (name: string) => (reveal && name === 'pii_reveal' ? '1' : undefined) }
	} as never) as Promise<Detail>;

const move = (db: D1Database | undefined, id: string, fields: Record<string, string>) => {
	const body = new FormData();
	for (const [name, value] of Object.entries(fields)) body.set(name, value);
	return actions.status({
		params: { id },
		locals: { user: shopAdmin },
		platform: { env: { DB: db } },
		request: new Request('https://site.test/admin/orders', { method: 'POST', body })
	} as never) as Promise<{ status?: number; moved?: string }>;
};

describe('/admin/orders/[id]: gifts, addresses and regional pricing', () => {
	it('tells staff where to send a digital gift, masked unless revealed', async () => {
		const db = createSqliteD1();
		const order = await seed(db);
		await makeGift(db, order.id, 'ada@example.com');

		const masked = await view(db, order.id);
		expect(masked.order.isGift).toBe(true);
		expect(masked.order.digitalGiftTo).toBeTruthy();
		expect(masked.order.digitalGiftTo).not.toBe('ada@example.com');

		const revealed = await view(db, order.id, owner, true);
		expect(revealed.order.digitalGiftTo).toBe('ada@example.com');
	});

	it('names no recipient when the list owner has no account email', async () => {
		const db = createSqliteD1();
		const order = await seed(db);
		await makeGift(db, order.id, null);
		expect((await view(db, order.id)).order.digitalGiftTo).toBeNull();
	});

	it('shows the whole address only when revealed, leaving out empty parts', async () => {
		const db = createSqliteD1();
		const order = await seed(db, {
			shippingAddress: {
				name: 'Grace Hopper',
				line1: '7 Navy Way',
				city: 'Arlington',
				postalCode: '22201',
				country: 'US'
			}
		});
		const { address } = (await view(db, order.id, owner, true)).order;
		expect(address).toMatchObject({ name: 'Grace Hopper', lines: '7 Navy Way, Arlington, 22201' });
	});

	it('explains a regional price, naming a country it could not tell as unknown', async () => {
		const db = createSqliteD1();
		const order = await seed(db, {
			regional: {
				multiplier: 0.7,
				baseSubtotalCents: 2000,
				countries: { request: 'IN', shipping: null, billing: null }
			}
		});
		expect((await view(db, order.id)).order.regional).toEqual({
			percent: 70,
			base: '$20.00',
			countries: 'request: IN, shipping: unknown, billing: unknown'
		});
	});

	it('links to no Stripe search before a card order has a payment reference', async () => {
		const db = createSqliteD1();
		const order = await seed(db, { paymentProvider: 'stripe' });
		expect((await view(db, order.id)).order.stripeUrl).toBeNull();
	});

	it('answers without a database, or for an order that does not exist', async () => {
		await expect(view(undefined, 'x')).rejects.toMatchObject({ status: 503 });
		expect((await move(undefined, 'x', { status: 'paid' })).status).toBe(503);
		expect((await move(createSqliteD1(), 'x', { status: 'paid' })).status).toBe(404);
		await expect(
			listLoad({
				locals: { user: shopAdmin },
				platform: { env: {} },
				url: new URL('https://site.test/admin/orders'),
				cookies: { get: () => undefined }
			} as never)
		).rejects.toMatchObject({ status: 503 });
	});

	it('lists an order with no payment provider as a dash', async () => {
		const db = createSqliteD1();
		await seed(db, { paymentProvider: undefined });
		const data = (await listLoad({
			locals: { user: shopAdmin },
			platform: { env: { DB: db } },
			url: new URL('https://site.test/admin/orders'),
			cookies: { get: () => undefined }
		} as never)) as { orders: Array<{ provider: string }> };
		expect(data.orders[0].provider).toBe('—');
	});
});

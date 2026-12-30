import '../helpers/server-response';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { D1Database } from '@cloudflare/workers-types';
import {
	canTransition,
	createOrder,
	createProduct,
	getOrder,
	ORDER_STATUSES,
	priceCart,
	transitionOrder
} from '@nebulakit/commerce';
import { createSqliteD1 } from '../helpers/sqlite-d1';
import { adminMoves } from '../../src/lib/server/order-moves';
import { actions, load } from '../../src/routes/admin/orders/[id]/+page.server';
import { AUDIT_RULES } from '../../src/lib/server/audit';

const shopAdmin = { isAdmin: true, permissions: ['shop'] } as never;
const plainAdmin = { isAdmin: true, permissions: [] } as never;

async function seed(db: D1Database, paymentProvider: string) {
	const mug = await createProduct(db, {
		slug: 'mug',
		name: 'Mug',
		priceCents: 1250,
		type: 'digital'
	});
	const cart = await priceCart([{ productId: mug.id, quantity: 1 }], async () => mug);
	return createOrder(db, cart, {
		email: 'grace@example.com',
		shippingAddress: null,
		paymentProvider
	});
}

function move(
	db: D1Database,
	id: string,
	fields: Record<string, string>,
	user: unknown = shopAdmin
) {
	const body = new FormData();
	for (const [name, value] of Object.entries(fields)) body.set(name, value);
	return actions.status({
		params: { id },
		locals: { user },
		platform: { env: { DB: db } },
		request: new Request('https://site.test/admin/orders', { method: 'POST', body })
	} as never) as Promise<{ status?: number; moved?: string }>;
}

describe('adminMoves', () => {
	it('only ever offers moves the order state machine allows', () => {
		fc.assert(
			fc.property(
				fc.constantFrom(...ORDER_STATUSES),
				fc.option(fc.constantFrom('stripe', 'manual')),
				(status, provider) => {
					const moves = adminMoves(status, provider);
					expect(moves.every((to) => canTransition(status, to))).toBe(true);
					if (status === 'pending' && provider === 'stripe') expect(moves).toEqual([]);
				}
			)
		);
	});
});

describe('/admin/orders/[id] status action', () => {
	it('walks a manual order to shipped and keeps the tracking reference', async () => {
		const db = createSqliteD1();
		const order = await seed(db, 'manual');
		for (const status of ['paid', 'fulfilling']) {
			expect(await move(db, order.id, { status })).toEqual({ moved: status });
		}
		expect(await move(db, order.id, { status: 'shipped', reference: ' 1Z999 ' })).toEqual({
			moved: 'shipped'
		});
		expect(await getOrder(db, order.id)).toMatchObject({
			status: 'shipped',
			fulfillmentReference: '1Z999'
		});
	});

	it('refuses a move that is not offered, and leaves the order alone', async () => {
		const db = createSqliteD1();
		const order = await seed(db, 'stripe');
		for (const status of ['paid', 'cancelled', 'shipped', 'nonsense']) {
			expect((await move(db, order.id, { status })).status).toBe(409);
		}
		expect((await getOrder(db, order.id))?.status).toBe('pending');
	});

	it('refuses an over-long reference', async () => {
		const db = createSqliteD1();
		const order = await seed(db, 'manual');
		await transitionOrder(db, order.id, 'paid');
		await transitionOrder(db, order.id, 'fulfilling');
		const result = await move(db, order.id, { status: 'shipped', reference: 'x'.repeat(201) });
		expect(result.status).toBe(422);
		expect((await getOrder(db, order.id))?.status).toBe('fulfilling');
	});

	it('needs the shop permission', async () => {
		const db = createSqliteD1();
		const order = await seed(db, 'manual');
		await expect(move(db, order.id, { status: 'paid' }, plainAdmin)).rejects.toMatchObject({
			status: 403
		});
		expect((await getOrder(db, order.id))?.status).toBe('pending');
	});

	it('offers the moves on the page and is in the audit log', async () => {
		const db = createSqliteD1();
		const order = await seed(db, 'manual');
		const data = (await load({
			params: { id: order.id },
			locals: { user: shopAdmin },
			platform: { env: { DB: db } },
			cookies: { get: () => undefined }
		} as never)) as { order: { moves: string[] } };
		expect(data.order.moves).toEqual(['paid', 'cancelled']);
		expect(AUDIT_RULES['ACTION /admin/orders/[id]?/status']).toBeDefined();
	});
});

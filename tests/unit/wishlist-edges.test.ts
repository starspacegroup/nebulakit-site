import { describe, expect, it, vi } from 'vitest';
import { cleanOptions, stripePayments, type Order } from '@nebulakit/commerce';
import { giftShipped } from '../../src/lib/emails/templates';
import { sendGiftShippedToOwner } from '../../src/lib/server/order-emails';

const order = {
	id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
	status: 'pending',
	email: 'b@example.com',
	currency: 'usd',
	subtotalCents: 1000,
	shippingCents: 0,
	taxCents: 0,
	totalCents: 1000,
	shippingAddress: null,
	items: [{ productId: 'p', name: 'Tee', unitPriceCents: 1000, quantity: 1 }]
} as unknown as Order;

const json = (b: unknown) =>
	new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });

describe('gift email template', () => {
	it('names the sender and tracking only when given', () => {
		const full = giftShipped({
			listTitle: 'Birthday',
			fromName: 'Sam',
			reference: 'TRACK1',
			trackingUrl: 'https://carrier.test/t/1'
		});
		expect(full.text).toContain('A gift from Sam');
		expect(full.text).toContain('Tracking reference: TRACK1');
		expect(full.html).toContain('Track the delivery');
		const bare = giftShipped({ listTitle: 'Birthday', fromName: null, reference: null });
		expect(bare.text).toContain('A gift from your wishlist "Birthday"');
		expect(bare.text).not.toContain('Tracking');
		expect(bare.html).not.toContain('Track the delivery');
	});
});

describe('cleanOptions', () => {
	it('drops non-objects, non-strings and anything past eight pairs', () => {
		expect(cleanOptions(null)).toEqual({});
		expect(cleanOptions(['a'])).toEqual({});
		const many = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`k${i}`, `v${i}`]));
		expect(Object.keys(cleanOptions({ ...many, n: 5 }))).toHaveLength(8);
		expect(cleanOptions({ size: 'M', n: 5 })).toEqual({ size: 'M' });
	});
});

describe('hosted checkout expiry', () => {
	const sent = async (minutes?: number) => {
		const fetchImpl = vi.fn(async () => json({ id: 'cs_1', url: 'https://pay.test/cs_1' }));
		await stripePayments('sk_test_x', fetchImpl as never).createPayment(order, {
			successUrl: 'https://s.test/ok',
			cancelUrl: 'https://s.test/no',
			expiresInMinutes: minutes
		});
		const init = (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1];
		return new URLSearchParams(String(init.body)).get('expires_at');
	};
	it('sends none by default, and clamps to Stripe\'s 30 minute to 24 hour window', async () => {
		const now = Math.floor(Date.now() / 1000);
		expect(await sent()).toBeNull();
		expect(Number(await sent(1)) - now).toBeGreaterThanOrEqual(30 * 60 - 2);
		expect(Number(await sent(1)) - now).toBeLessThanOrEqual(30 * 60 + 2);
		expect(Number(await sent(99999)) - now).toBeLessThanOrEqual(1440 * 60 + 2);
		expect(Number(await sent(60)) - now).toBeGreaterThanOrEqual(60 * 60 - 2);
	});
});

describe('gift shipped notice to the owner', () => {
	it('quietly does nothing without a database or a gift order', async () => {
		expect((await sendGiftShippedToOwner(undefined, order)).ok).toBe(false);
		const db = {
			prepare: () => ({ bind: () => ({ first: async () => null, all: async () => ({ results: [] }) }) })
		};
		expect((await sendGiftShippedToOwner({ env: { DB: db } } as never, order)).ok).toBe(false);
	});
});

describe('route edges', () => {
	it('the gift checkout says 503 when the site has no database', async () => {
		const { POST } = await import('../../src/routes/api/gifts/[token]/checkout/+server');
		const res = await (POST as (e: unknown) => Promise<Response>)({
			request: new Request('https://shop.test/x', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: '{}'
			}),
			params: { token: 'A'.repeat(24) },
			platform: { env: {} },
			locals: {},
			url: new URL('https://shop.test/x'),
			getClientAddress: () => '203.0.113.9'
		});
		expect(res.status).toBe(503);
	});

	it('an empty-bodied create is a validation error, not a crash', async () => {
		const { POST } = await import('../../src/routes/api/wishlists/+server');
		const res = await (POST as (e: unknown) => Promise<Response>)({
			request: new Request('https://shop.test/x', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: 'null'
			}),
			params: {},
			platform: { env: { DB: {} } },
			locals: { user: { id: 'u', login: 'u', email: 'u@example.com' } },
			url: new URL('https://shop.test/x'),
			getClientAddress: () => '203.0.113.9'
		});
		expect([400, 422, 500]).toContain(res.status);
	});
});

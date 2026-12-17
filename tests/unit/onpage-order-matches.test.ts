/**
 * orderMatches decides whether a repeat checkout submit must reprice the
 * order. A false positive would charge a stale amount, so: an order always
 * matches the cart it was built from, and changing any one thing breaks it.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { orderMatches } from '../../src/lib/server/onpage-checkout';

type Any = Record<string, any>;

const addr = { name: 'Ada', line1: '1 Main', city: 'L', postalCode: '04240', country: 'US' };
const regional = { multiplier: 1.25, baseSubtotalCents: 1000, countries: ['US', 'CA'] };

function pair(over: { order?: Any; input?: Any } = {}) {
	const order: Any = {
		email: 'a@x.co',
		shippingAddress: addr,
		regional,
		currency: 'usd',
		subtotalCents: 2000,
		shippingCents: 300,
		taxCents: 100,
		totalCents: 2400,
		items: [{ productId: 'p1', quantity: 2, unitPriceCents: 1000, lineTotalCents: 2000 }],
		...over.order
	};
	const input: Any = {
		email: 'a@x.co',
		shippingAddress: { ...addr },
		regional: { ...regional, countries: [...regional.countries] },
		cart: {
			currency: 'usd',
			subtotalCents: 2000,
			shippingCents: 300,
			taxCents: 100,
			totalCents: 2400,
			lines: [
				{
					product: { id: 'p1' },
					quantity: 2,
					unitPriceCents: 1000,
					lineTotalCents: 2000
				}
			]
		},
		...over.input
	};
	return orderMatches(order as never, input as never);
}

describe('orderMatches', () => {
	it('matches the cart the order came from', () => {
		expect(pair()).toBe(true);
	});

	it('treats a missing address and missing regional pricing on both sides as equal', () => {
		expect(
			pair({
				order: { shippingAddress: null, regional: null },
				input: { shippingAddress: null, regional: null }
			})
		).toBe(true);
		expect(pair({ order: { shippingAddress: undefined }, input: { shippingAddress: null } })).toBe(
			true
		);
	});

	it('is false when only one side has an address or regional pricing', () => {
		expect(pair({ order: { shippingAddress: null } })).toBe(false);
		expect(pair({ input: { shippingAddress: null } })).toBe(false);
		expect(pair({ order: { regional: null } })).toBe(false);
		expect(pair({ input: { regional: null } })).toBe(false);
	});

	it('compares the multiplier to the cent, so float noise does not reprice', () => {
		expect(pair({ input: { regional: { ...regional, multiplier: 1.2500001 } } })).toBe(true);
		expect(pair({ input: { regional: { ...regional, multiplier: 1.26 } } })).toBe(false);
		expect(pair({ input: { regional: { ...regional, baseSubtotalCents: 999 } } })).toBe(false);
		expect(pair({ input: { regional: { ...regional, countries: ['US'] } } })).toBe(false);
	});

	it('is false when any money field, the email, or the address differs', () => {
		for (const k of ['subtotalCents', 'shippingCents', 'taxCents', 'totalCents']) {
			expect(pair({ order: { [k]: 1 } }), k).toBe(false);
		}
		expect(pair({ order: { currency: 'eur' } })).toBe(false);
		expect(pair({ order: { email: 'b@x.co' } })).toBe(false);
		expect(pair({ order: { shippingAddress: { ...addr, city: 'Other' } } })).toBe(false);
	});

	it('is false when the lines differ in count or in any item field', () => {
		const item = { productId: 'p1', quantity: 2, unitPriceCents: 1000, lineTotalCents: 2000 };
		expect(pair({ order: { items: [] } })).toBe(false);
		expect(pair({ order: { items: [item, item] } })).toBe(false);
		for (const k of ['productId', 'quantity', 'unitPriceCents', 'lineTotalCents']) {
			const changed = { ...item, [k]: k === 'productId' ? 'p2' : 7 };
			expect(pair({ order: { items: [changed] } }), k).toBe(false);
		}
	});

	it('property: any single changed quantity or price breaks the match', () => {
		fc.assert(
			fc.property(
				fc.integer({ min: 1, max: 20 }),
				fc.integer({ min: 0, max: 100_000 }),
				fc.integer({ min: 1, max: 20 }),
				fc.integer({ min: 0, max: 100_000 }),
				(q, price, q2, price2) => {
					const mk = (qty: number, p: number) => ({
						productId: 'p1',
						quantity: qty,
						unitPriceCents: p,
						lineTotalCents: qty * p
					});
					const input = {
						cart: {
							currency: 'usd',
							subtotalCents: 2000,
							shippingCents: 300,
							taxCents: 100,
							totalCents: 2400,
							lines: [
								{
									product: { id: 'p1' },
									quantity: q,
									unitPriceCents: price,
									lineTotalCents: q * price
								}
							]
						}
					};
					expect(pair({ order: { items: [mk(q2, price2)] }, input })).toBe(
						q === q2 && price === price2
					);
				}
			)
		);
	});
});

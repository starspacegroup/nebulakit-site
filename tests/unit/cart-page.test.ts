import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import fc from 'fast-check';
import CartPage from '../../src/routes/cart/+page.svelte';
import { CART_STORAGE_KEY, loadCart, saveCart, type Cart } from '../../src/lib/shop/cart';

/**
 * Sending a shopper to Stripe's page is not a sale: they can back out, and Stripe brings them
 * to /cart again. The cart has to still be there. It is emptied when they come back with
 * ?order=, or at once when the shop takes payment by hand.
 */

const STRIPE_PAGE = 'https://checkout.stripe.com/c/pay/cs_test_1';
const ebook: Cart[number] = {
	productId: 'prod-1',
	slug: 'ebook',
	name: 'E-book',
	unitPriceCents: 1200,
	currency: 'usd',
	physical: false,
	quantity: 2
};

function answerCheckout(redirectUrl: string | null) {
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string) =>
			url === '/api/v1/checkout'
				? Response.json(
						{
							order: { id: 'order-1', totalCents: 2400, currency: 'usd' },
							payment: { redirectUrl }
						},
						{ status: 201 }
					)
				: Response.json({ error: 'no quote' }, { status: 503 })
		)
	);
}

async function placeOrder(cart: Cart, redirectUrl: string | null) {
	saveCart(localStorage, cart);
	answerCheckout(redirectUrl);
	const location = { href: 'http://localhost/cart', origin: 'http://localhost' };
	vi.stubGlobal('location', location);
	render(CartPage, { data: { checkout: null } as never });
	const button = await screen.findByRole('button', { name: 'Place order' });
	await fireEvent.submit(button.closest('form')!);
	return location;
}

beforeEach(() => localStorage.removeItem(CART_STORAGE_KEY));
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe('cart checkout', () => {
	it('keeps the cart while the shopper is on the payment page', async () => {
		const location = await placeOrder([ebook], STRIPE_PAGE);
		await vi.waitFor(() => expect(location.href).toBe(STRIPE_PAGE));
		expect(loadCart(localStorage)).toEqual([ebook]);
	});

	it('empties the cart when the order waits for a manual payment', async () => {
		await placeOrder([ebook], null);
		expect(await screen.findByText(/Order placed/)).toBeTruthy();
		expect(loadCart(localStorage)).toEqual([]);
	});

	it('keeps any cart, line for line, on the way to the payment page', async () => {
		const line = fc.record({
			productId: fc.uuid(),
			slug: fc.stringMatching(/^[a-z]{1,12}$/),
			name: fc.stringMatching(/^[A-Za-z]{1,12}$/),
			unitPriceCents: fc.integer({ min: 0, max: 100_000 }),
			currency: fc.constant('usd'),
			physical: fc.constant(false),
			quantity: fc.integer({ min: 1, max: 20 })
		});
		await fc.assert(
			fc.asyncProperty(
				fc.uniqueArray(line, { minLength: 1, maxLength: 5, selector: (l) => l.productId }),
				async (cart) => {
					const location = await placeOrder(cart, STRIPE_PAGE);
					await vi.waitFor(() => expect(location.href).toBe(STRIPE_PAGE));
					expect(loadCart(localStorage)).toEqual(cart);
					cleanup();
					vi.unstubAllGlobals();
				}
			),
			{ numRuns: 15 }
		);
	});
});

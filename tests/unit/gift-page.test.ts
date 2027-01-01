import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';

const { invalidateAll } = vi.hoisted(() => ({ invalidateAll: vi.fn(async () => {}) }));
vi.mock('$app/navigation', () => ({ invalidateAll }));
vi.mock('$app/state', () => ({ page: { url: new URL('http://localhost/w/tok') } }));

import GiftPage from '../../src/routes/w/[token]/+page.svelte';

/**
 * Without Stripe there is no payment page to send the buyer to: the order is placed the moment
 * they press the button. The page has to say so as a success, and must not leave the same gift
 * filled in under a live button, which places a second order.
 */

const data = {
	token: 'tok',
	wishlist: {
		title: 'Birthday',
		ownerName: 'Sam',
		note: '',
		country: 'US',
		canReceive: true,
		items: [
			{
				id: 'item-1',
				product: {
					name: 'Mug',
					priceCents: 1200,
					currency: 'usd',
					imageUrl: null,
					available: true
				},
				options: {},
				note: '',
				priority: 2,
				wanted: 3,
				remaining: 3
			}
		]
	}
};

async function buy(status: number, body: unknown) {
	const fetchMock = vi.fn(async () => Response.json(body, { status }));
	vi.stubGlobal('fetch', fetchMock);
	render(GiftPage, { data: data as never });
	await fireEvent.input(screen.getByRole('spinbutton'), { target: { value: '1' } });
	await fireEvent.input(screen.getByLabelText(/Your email/), {
		target: { value: 'buyer@example.com' }
	});
	const button = screen.getByRole('button', { name: 'Continue to payment' });
	await fireEvent.submit(button.closest('form')!);
	return fetchMock;
}

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	invalidateAll.mockClear();
});

describe('gift checkout without a payment page', () => {
	const placed = {
		order: { id: 'order-1', totalCents: 1750, currency: 'usd' },
		payment: { provider: 'manual', redirectUrl: null }
	};

	it('confirms the order as a success, not an error', async () => {
		await buy(201, placed);
		const notice = await screen.findByRole('status');
		expect(notice.textContent).toContain('Your order is placed');
		expect(notice.textContent).toContain('$17.50');
		expect(notice.textContent).toContain('buyer@example.com');
		expect(screen.queryByRole('alert')).toBeNull();
		expect(document.activeElement).toBe(notice);
	});

	it('takes the form away so the same gift cannot be ordered again', async () => {
		await buy(201, placed);
		await screen.findByRole('status');
		expect(screen.queryByRole('button', { name: 'Continue to payment' })).toBeNull();
		expect((screen.getByRole('spinbutton') as HTMLInputElement).value).toBe('0');
		expect(invalidateAll).toHaveBeenCalledTimes(1);
	});

	it('drops the confirmation once the buyer picks another gift', async () => {
		await buy(201, placed);
		await screen.findByRole('status');
		await fireEvent.input(screen.getByRole('spinbutton'), { target: { value: '1' } });
		expect(screen.queryByRole('status')).toBeNull();
		expect(screen.getByRole('button', { name: 'Continue to payment' })).toBeTruthy();
	});

	it('keeps the form and shows an alert when the order is refused', async () => {
		await buy(409, { error: 'Someone just bought one of these.' });
		expect((await screen.findByRole('alert')).textContent).toContain('Someone just bought');
		expect(screen.getByRole('button', { name: 'Continue to payment' })).toBeTruthy();
		expect(screen.queryByRole('status')).toBeNull();
	});
});

import { render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import Page from '../../src/routes/admin/orders/[id]/+page.svelte';
import { settleDialog } from '../../src/lib/ui/dialogs';

// SvelteKit's enhance refuses happy-dom's cloned form, so keep the submit handler and call it here.
const submits = vi.hoisted(() => [] as Array<(input: unknown) => Promise<unknown>>);
vi.mock('$app/forms', () => ({
	enhance: (_form: unknown, submit: (input: unknown) => Promise<unknown>) => {
		submits.push(submit);
		return { destroy() {} };
	}
}));

async function submit(status: string, answer?: boolean) {
	const formData = new FormData();
	formData.set('status', status);
	const cancel = vi.fn();
	const running = submits.at(-1)!({ formData, cancel });
	if (answer !== undefined) settleDialog(answer);
	await running;
	return cancel;
}

const order = {
	id: 'o1',
	ref: 'o1',
	status: 'fulfilling',
	moves: ['shipped', 'cancelled'],
	fulfillmentReference: null,
	isGift: false,
	email: 'g***@example.com',
	digitalGiftTo: null,
	created: 'now',
	updated: 'now',
	address: null,
	items: [],
	subtotal: '$1.00',
	shipping: '$0.00',
	tax: '$0.00',
	total: '$1.00',
	regional: null,
	paymentProvider: 'manual',
	paymentReference: null,
	stripeUrl: null
};

const show = (changes: Record<string, unknown>, form?: unknown) =>
	render(Page, {
		props: { data: { order: { ...order, ...changes }, events: [] }, form } as never
	});

describe('order page', () => {
	it('offers each move as a button, with a tracking field before shipping', () => {
		show({});
		expect(screen.getByRole('button', { name: 'Mark as shipped' })).toHaveProperty(
			'value',
			'shipped'
		);
		expect(screen.getByRole('button', { name: 'Cancel order' })).toBeTruthy();
		expect(screen.getByLabelText('Tracking reference (optional)')).toBeTruthy();
	});

	it('asks before shipping or cancelling, and sends nothing when the answer is no', async () => {
		show({});
		expect(await submit('shipped', false)).toHaveBeenCalled();
		expect(await submit('cancelled', true)).not.toHaveBeenCalled();
		expect(await submit('delivered')).not.toHaveBeenCalled();
	});

	it('says why a pending Stripe order has no buttons', () => {
		show({ status: 'pending', moves: [], paymentProvider: 'stripe' });
		expect(screen.queryByRole('button')).toBeNull();
		expect(screen.getByText(/Waiting for Stripe/)).toBeTruthy();
	});

	it('shows the stored reference and a refused move', () => {
		show(
			{ status: 'shipped', moves: ['delivered'], fulfillmentReference: '1Z999' },
			{ message: 'The order changed while it was being updated' }
		);
		expect(screen.getByText('1Z999')).toBeTruthy();
		expect(screen.getByRole('alert').textContent).toContain('changed while');
		expect(screen.queryByLabelText('Tracking reference (optional)')).toBeNull();
	});
});

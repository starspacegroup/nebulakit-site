/**
 * Deleting a wishlist is permanent (items and share link go with it), so one click must not do it.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const goto = vi.hoisted(() => vi.fn());
vi.mock('$app/navigation', () => ({ goto, invalidateAll: vi.fn() }));

import { activeDialog, resetDialogs, settleDialog } from '../../src/lib/ui/dialogs';
import Page from '../../src/routes/wishlists/[id]/+page.svelte';

const data = {
	origin: 'https://example.test',
	products: [],
	addresses: [],
	wishlist: {
		id: 'w1',
		title: 'Birthday',
		note: '',
		displayName: '',
		shareToken: 't',
		visibility: 'private',
		addressId: null,
		showCountry: false,
		surprise: false,
		items: [],
		gifts: []
	}
};

describe('deleting a wishlist', () => {
	const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));

	beforeEach(() => {
		vi.stubGlobal('fetch', fetchMock);
	});
	afterEach(() => {
		resetDialogs();
		vi.unstubAllGlobals();
		vi.clearAllMocks();
	});

	async function press() {
		render(Page, { props: { data: data as never } });
		await fireEvent.click(screen.getByRole('button', { name: 'Delete this wishlist' }));
	}

	it('asks first and sends nothing while the question is open', async () => {
		await press();
		expect(get(activeDialog)).toMatchObject({
			kind: 'confirm',
			title: 'Delete “Birthday”?',
			tone: 'danger'
		});
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('keeps the list when the answer is no', async () => {
		await press();
		settleDialog(false);
		await Promise.resolve();
		expect(fetchMock).not.toHaveBeenCalled();
		expect(goto).not.toHaveBeenCalled();
	});

	it('deletes and leaves the page when the answer is yes', async () => {
		await press();
		settleDialog(true);
		await waitFor(() => expect(goto).toHaveBeenCalledWith('/wishlists'));
		expect(fetchMock).toHaveBeenCalledWith(
			'/api/wishlists/w1',
			expect.objectContaining({ method: 'DELETE' })
		);
	});
});

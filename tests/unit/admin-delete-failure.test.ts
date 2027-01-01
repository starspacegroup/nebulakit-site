/**
 * A delete the server refuses, or that never reaches it, must say so in the dialog that asked.
 * Before, the dialog stayed open and nothing happened.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AiKeys from '../../src/routes/admin/ai-keys/+page.svelte';
import AuthKeys from '../../src/routes/admin/auth-keys/+page.svelte';
import Content from '../../src/routes/admin/cms/[type]/+page.svelte';

vi.mock('$app/navigation', () => ({ invalidateAll: vi.fn(async () => {}), goto: vi.fn() }));

const key = {
	id: 'k1',
	name: 'Spare',
	provider: 'discord',
	type: 'oauth',
	clientId: 'abc',
	models: [],
	enabled: true,
	createdAt: '2026-01-01T00:00:00Z'
};

const content = {
	contentType: { id: 'blog', slug: 'blog', name: 'Blog Posts', fields: [], settings: {} },
	items: [
		{
			id: 'a',
			title: 'Spare',
			slug: 'a',
			status: 'draft',
			fields: {},
			createdAt: '2026-01-01T00:00:00Z',
			updatedAt: '2026-01-01T00:00:00Z'
		}
	],
	tags: [],
	totalItems: 1,
	totalPages: 1,
	currentPage: 1,
	filters: { status: '', search: '' }
};

const pages = [
	{
		name: 'AI provider keys',
		show: () => render(AiKeys, { props: { data: { keys: [key] } as never } }),
		open: 'Delete Spare',
		confirm: 'Confirm'
	},
	{
		name: 'sign-in keys',
		show: () => render(AuthKeys, { props: { data: { keys: [key] } as never } }),
		open: 'Delete Spare',
		confirm: 'Confirm'
	},
	{
		name: 'content items',
		show: () => render(Content, { props: { data: content as never } }),
		open: 'Delete',
		confirm: 'Delete'
	}
];

describe.each(pages)('a failed delete on $name', ({ show, open, confirm }) => {
	afterEach(() => vi.unstubAllGlobals());

	async function ask() {
		await fireEvent.click(screen.getByRole('button', { name: open }));
	}

	// The dialog's button comes after the row's, which may share its name.
	async function answer() {
		const buttons = screen.getAllByRole('button', { name: confirm });
		await fireEvent.click(buttons[buttons.length - 1]);
	}

	it('shows the reason the server gave and keeps the dialog', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('{"message":"Owner access required"}', { status: 403 }))
		);
		show();
		await ask();
		await answer();

		await waitFor(() =>
			expect(screen.getByRole('alert').textContent).toContain('Owner access required')
		);
		expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
	});

	it('says it was not deleted when the server gives no reason or cannot be reached', async () => {
		// Only the deletes are scripted: a page may load other things on its own.
		const remove = vi
			.fn()
			.mockResolvedValueOnce(new Response('<html>', { status: 502 }))
			.mockRejectedValueOnce(new TypeError('offline'));
		vi.stubGlobal(
			'fetch',
			vi.fn(async (_url: string, init?: RequestInit) =>
				init?.method === 'DELETE' ? remove() : new Response('{}')
			)
		);
		show();
		await ask();

		await answer();
		await waitFor(() =>
			expect(screen.getByRole('alert').textContent).toContain('It was not deleted. Try again.')
		);
		await answer();
		await waitFor(() =>
			expect(screen.getByRole('alert').textContent).toContain('Check your connection')
		);
	});

	it('does not carry the message into the next question', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('{}', { status: 500 }))
		);
		show();
		await ask();
		await answer();
		await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());

		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		await ask();

		expect(screen.queryByRole('alert')).toBeNull();
	});
});

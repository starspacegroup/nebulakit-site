/**
 * The admin content list. A page link or a switch to another content type keeps the same
 * route, so SvelteKit reuses the component and only hands it new `data`.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invalidateAll } from '$app/navigation';
import Page from '../../src/routes/admin/cms/[type]/+page.svelte';

vi.mock('$app/navigation', () => ({ invalidateAll: vi.fn(async () => {}), goto: vi.fn() }));

const type = (slug: string, name: string) => ({
	id: slug,
	slug,
	name,
	fields: [],
	settings: {}
});

const item = (id: string, title: string) => ({
	id,
	title,
	slug: id,
	status: 'draft',
	fields: {},
	createdAt: '2026-01-01T00:00:00Z',
	updatedAt: '2026-01-01T00:00:00Z'
});

const data = (over: Record<string, unknown> = {}) =>
	({
		contentType: type('blog', 'Blog Posts'),
		items: [item('a', 'First page post')],
		tags: [],
		totalItems: 40,
		totalPages: 2,
		currentPage: 1,
		filters: { status: '', search: '' },
		...over
	}) as any;

describe('admin content list', () => {
	let fetchMock: ReturnType<typeof vi.fn>;

	beforeEach(() => {
		fetchMock = vi.fn(async () => ({
			ok: true,
			json: async () => ({ items: [], totalItems: 40, totalPages: 2, page: 1 })
		}));
		vi.stubGlobal('fetch', fetchMock);
	});

	afterEach(() => vi.unstubAllGlobals());

	it('shows the new rows when the page changes', async () => {
		const { rerender } = render(Page, { data: data() });

		await rerender({ data: data({ items: [item('b', 'Second page post')], currentPage: 2 }) });

		expect(screen.getByText('Second page post')).toBeTruthy();
		expect(screen.queryByText('First page post')).toBeNull();
		expect(screen.getByRole('link', { name: '2' }).className).toContain('active');
	});

	it('shows the other type when the content type changes', async () => {
		const { rerender } = render(Page, { data: data() });

		await rerender({
			data: data({
				contentType: type('faq', 'Questions'),
				items: [item('q', 'A question')],
				totalPages: 1
			})
		});

		expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Questions');
		expect(screen.getByText('A question')).toBeTruthy();
		expect(screen.queryByText('First page post')).toBeNull();
	});

	it('encodes the search text in the page links', () => {
		render(Page, { data: data({ filters: { status: 'draft', search: 'fish & chips' } }) });

		const href = screen.getByRole('link', { name: '2' }).getAttribute('href')!;
		const params = new URL(href, 'http://x').searchParams;
		expect(params.get('search')).toBe('fish & chips');
		expect(params.get('status')).toBe('draft');
		expect(params.get('page')).toBe('2');
	});

	it('puts what is typed into the page links', async () => {
		fetchMock.mockImplementation(() => new Promise(() => {}));
		render(Page, { data: data() });

		await fireEvent.input(screen.getByPlaceholderText(/search/i), { target: { value: 'typed' } });

		expect(screen.getByRole('link', { name: '2' }).getAttribute('href')).toBe(
			'/admin/cms/blog?page=2&search=typed'
		);
	});

	it('starts a changed filter at the first page', async () => {
		render(Page, { data: data({ currentPage: 2 }) });

		await fireEvent.input(screen.getByPlaceholderText(/search/i), { target: { value: 'x' } });

		await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/cms/blog?search=x'));
	});

	it('stays on the shown page after a delete, not the page in the URL', async () => {
		const found = [item('m', 'Match')];
		fetchMock.mockImplementation(async () => ({
			ok: true,
			json: async () => ({ items: found, totalItems: 40, totalPages: 2, page: 1 })
		}));
		// The URL still says page 2 after a filter is typed, so the reload brings page 2 again.
		const urlData = () => data({ currentPage: 2 });
		const { rerender } = render(Page, { data: urlData() });
		vi.mocked(invalidateAll).mockImplementationOnce(async () => {
			await rerender({ data: urlData() });
		});

		await fireEvent.input(screen.getByPlaceholderText(/search/i), { target: { value: 'x' } });
		await screen.findByText('Match');
		await fireEvent.click(screen.getByTitle('Delete'));
		await fireEvent.click(screen.getByText('Delete', { selector: '.modal-footer button' }));

		await waitFor(() => expect(invalidateAll).toHaveBeenCalled());
		await waitFor(() => expect(fetchMock.mock.calls.at(-1)![0]).toBe('/api/cms/blog?search=x'));
	});

	it('keeps the typed search when the same page reloads its data', async () => {
		const { rerender } = render(Page, { data: data() });
		const box = screen.getByPlaceholderText(/search/i) as HTMLInputElement;
		await fireEvent.input(box, { target: { value: 'typed' } });

		await rerender({ data: data() });

		expect(box.value).toBe('typed');
	});
});

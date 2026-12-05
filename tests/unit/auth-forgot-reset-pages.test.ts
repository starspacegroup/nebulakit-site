import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { writable } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from '$app/stores';
import ForgotPage from '../../src/routes/auth/forgot/+page.svelte';
import ResetPage from '../../src/routes/auth/reset/+page.svelte';

vi.mock('$app/stores', () => ({
	page: writable({ url: new URL('https://nebulakit.test/auth/reset'), params: {} })
}));

function at(path: string) {
	(page as unknown as ReturnType<typeof writable>).set({
		url: new URL(`https://nebulakit.test${path}`),
		params: {}
	});
}

function respond(ok: boolean, body: object) {
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => new Response(JSON.stringify(body), { status: ok ? 200 : 400 }))
	);
}

describe('forgot-password page', () => {
	beforeEach(() => {
		vi.unstubAllGlobals();
	});

	async function submit(email: string) {
		const { container } = render(ForgotPage);
		await fireEvent.input(container.querySelector('input[type="email"]') as HTMLInputElement, {
			target: { value: email }
		});
		await fireEvent.submit(container.querySelector('form') as HTMLFormElement);
	}

	it('sends the address and shows the answer in place of the form', async () => {
		respond(true, { message: 'A link is on its way.' });
		await submit('a@x.test');
		await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/on its way/));
		expect(fetch).toHaveBeenCalledWith(
			'/api/auth/forgot',
			expect.objectContaining({ body: JSON.stringify({ email: 'a@x.test' }) })
		);
	});

	it('shows a refusal', async () => {
		respond(false, { message: 'Too many attempts.' });
		await submit('a@x.test');
		await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/Too many/));
	});
});

describe('reset-password page', () => {
	beforeEach(() => {
		vi.unstubAllGlobals();
	});

	async function fill(first: string, second: string) {
		const { container } = render(ResetPage);
		const inputs = Array.from(
			container.querySelectorAll('input[type="password"]')
		) as HTMLInputElement[];
		await fireEvent.input(inputs[0], { target: { value: first } });
		await fireEvent.input(inputs[1], { target: { value: second } });
		return { inputs, form: container.querySelector('form') as HTMLFormElement };
	}

	it('says the link is incomplete when it has no token', () => {
		at('/auth/reset');
		render(ResetPage);
		expect(screen.getByRole('alert').textContent).toMatch(/incomplete/);
	});

	it('refuses mismatched passwords, then saves a matching pair with the token', async () => {
		at('/auth/reset?token=abc');
		respond(true, { message: 'ok' });
		const { inputs, form } = await fill('New-password-2!', 'different');
		await fireEvent.submit(form);
		expect(screen.getByRole('alert').textContent).toMatch(/passwords are not the same/);
		expect(fetch).not.toHaveBeenCalled();

		await fireEvent.input(inputs[1], { target: { value: 'New-password-2!' } });
		await fireEvent.submit(form);
		await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/Password updated/));
		expect(fetch).toHaveBeenCalledWith(
			'/api/auth/reset',
			expect.objectContaining({
				body: JSON.stringify({
					token: 'abc',
					password: 'New-password-2!',
					confirmPassword: 'New-password-2!'
				})
			})
		);
	});

	it('shows a refused link with a way to ask again', async () => {
		at('/auth/reset?token=abc');
		respond(false, { message: 'This reset link is invalid or has expired.' });
		const { form } = await fill('New-password-2!', 'New-password-2!');
		await fireEvent.submit(form);
		await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/expired/));
		expect(screen.getByRole('link', { name: /new link/i })).toBeTruthy();
	});
});

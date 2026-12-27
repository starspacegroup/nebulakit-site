import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { readable } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/stores', () => ({
	page: readable({
		url: new URL('http://localhost/profile'),
		params: {},
		status: 200,
		error: null,
		data: {},
		state: {},
		form: null
	})
}));

const layoutData = {
	hasAIProviders: false,
	cmsPaletteItems: [],
	gaMeasurementId: null,
	devAuthSimulationEnabled: false,
	timeZonePersonal: 'auto',
	timeZoneSource: 'default' as const,
	timeZoneLabel: 'UTC (UTC+00:00)'
};

describe('Profile Account Management UI', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.restoreAllMocks();
	});

	it('renders login emails and password management state', async () => {
		const ProfilePage = (await import('../../src/routes/profile/+page.svelte')).default;

		render(ProfilePage, {
			props: {
				data: {
					...layoutData,
					user: {
						id: 'user-1',
						login: 'user',
						email: 'primary@example.com',
						name: 'User',
						isOwner: false,
						isAdmin: false
					},
					connectedAccounts: [],
					configuredProviders: { github: true, discord: true },
					hasPassword: true,
					loginEmails: ['primary@example.com', 'alias@example.com']
				}
			}
		});

		expect(
			screen.getByText('Manage password access and merged email aliases for this account.')
		).toBeInTheDocument();
		expect(screen.getByText(/configured/i)).toBeInTheDocument();
		expect(screen.getByText('alias@example.com')).toBeInTheDocument();
	});

	it('updates password from the profile page', async () => {
		const ProfilePage = (await import('../../src/routes/profile/+page.svelte')).default;
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ success: true, hasPassword: true }), { status: 200 })
			);
		vi.stubGlobal('fetch', fetchMock);

		render(ProfilePage, {
			props: {
				data: {
					...layoutData,
					user: {
						id: 'user-1',
						login: 'user',
						email: 'primary@example.com',
						name: 'User',
						isOwner: false,
						isAdmin: false
					},
					connectedAccounts: [],
					configuredProviders: { github: true, discord: false },
					hasPassword: false,
					loginEmails: ['primary@example.com']
				}
			}
		});

		await fireEvent.input(screen.getByLabelText(/^new password$/i), {
			target: { value: 'UpdatedPass123!' }
		});
		await fireEvent.input(screen.getByLabelText(/confirm new password/i), {
			target: { value: 'UpdatedPass123!' }
		});
		await fireEvent.click(screen.getByRole('button', { name: /set password/i }));

		await waitFor(() => {
			expect(fetchMock).toHaveBeenCalledWith(
				'/api/auth/password',
				expect.objectContaining({ method: 'POST' })
			);
			expect(screen.getByText(/password updated/i)).toBeInTheDocument();
		});
	});

	it('merges another account from the profile page', async () => {
		const ProfilePage = (await import('../../src/routes/profile/+page.svelte')).default;
		const fetchMock = vi.fn().mockResolvedValueOnce(
			new Response(
				JSON.stringify({
					success: true,
					hasPassword: true,
					loginEmails: ['primary@example.com', 'merged@example.com'],
					connectedAccounts: [
						{ provider: 'github', provider_account_id: '123', created_at: '2024-01-01' }
					]
				}),
				{ status: 200 }
			)
		);
		vi.stubGlobal('fetch', fetchMock);

		render(ProfilePage, {
			props: {
				data: {
					...layoutData,
					user: {
						id: 'user-1',
						login: 'user',
						email: 'primary@example.com',
						name: 'User',
						isOwner: false,
						isAdmin: false
					},
					connectedAccounts: [],
					configuredProviders: { github: true, discord: false },
					hasPassword: true,
					loginEmails: ['primary@example.com']
				}
			}
		});

		await fireEvent.input(screen.getByLabelText(/account email to merge/i), {
			target: { value: 'merged@example.com' }
		});
		await fireEvent.input(screen.getByLabelText(/account password to merge/i), {
			target: { value: 'MergePass123!' }
		});
		await fireEvent.click(screen.getByRole('button', { name: /merge account/i }));

		await waitFor(() => {
			expect(fetchMock).toHaveBeenCalledWith(
				'/api/auth/merge',
				expect.objectContaining({ method: 'POST' })
			);
			expect(screen.getByText('merged@example.com')).toBeInTheDocument();
			expect(screen.getByText(/the accounts are merged/i)).toBeInTheDocument();
		});
	});

	async function renderProfile(user: Record<string, unknown> = {}) {
		const ProfilePage = (await import('../../src/routes/profile/+page.svelte')).default;
		render(ProfilePage, {
			props: {
				data: {
					...layoutData,
					user: {
						id: 'user-1',
						login: 'user',
						email: 'primary@example.com',
						isOwner: false,
						isAdmin: false,
						...user
					},
					connectedAccounts: [],
					configuredProviders: { github: true, discord: false },
					hasPassword: true,
					loginEmails: ['primary@example.com']
				}
			}
		});
	}

	async function confirmDelete() {
		await fireEvent.input(screen.getByLabelText(/your password/i), {
			target: { value: 'MyPass123!' }
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Delete account…' }));
		await fireEvent.input(screen.getByLabelText(/type delete to confirm/i), {
			target: { value: 'DELETE' }
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Delete forever' }));
	}

	it('deletes the account after the typed confirmation, and leaves the page', async () => {
		const fetchMock = vi.fn().mockResolvedValueOnce(new Response('{}', { status: 200 }));
		vi.stubGlobal('fetch', fetchMock);
		const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
		await renderProfile();

		await confirmDelete();

		await waitFor(() => expect(assign).toHaveBeenCalledWith('/'));
		expect(fetchMock).toHaveBeenCalledWith(
			'/api/auth/account',
			expect.objectContaining({
				method: 'DELETE',
				body: JSON.stringify({ confirm: 'DELETE', password: 'MyPass123!' })
			})
		);
	});

	it('shows why an account was not deleted', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValueOnce(
				new Response(JSON.stringify({ message: 'That password is not correct.' }), {
					status: 403
				})
			)
		);
		await renderProfile();

		await confirmDelete();

		await waitFor(() =>
			expect(screen.getByText('That password is not correct.')).toBeInTheDocument()
		);
	});

	it.each([
		['the owner', { isOwner: true }],
		['an impersonator', { impersonator: { id: 'adm', login: 'adm' } }],
		['a simulated user', { isPretend: true }]
	])('offers no account deletion to %s', async (_name, user) => {
		await renderProfile(user);

		expect(screen.queryByRole('button', { name: 'Delete account…' })).not.toBeInTheDocument();
	});

	it('shows connect options for pretend users in dev simulation even when providers are unconfigured', async () => {
		const ProfilePage = (await import('../../src/routes/profile/+page.svelte')).default;

		render(ProfilePage, {
			props: {
				data: {
					...layoutData,
					user: {
						id: 'dev-user-1',
						login: 'pretend-user',
						email: 'pretend@example.dev',
						name: 'Pretend User',
						isOwner: false,
						isAdmin: false,
						isPretend: true
					},
					connectedAccounts: [],
					configuredProviders: { github: false, discord: false },
					devAuthSimulationEnabled: true,
					timeZonePersonal: 'auto',
					timeZoneSource: 'default' as const,
					timeZoneLabel: 'UTC (UTC+00:00)',
					hasPassword: false,
					loginEmails: ['pretend@example.dev']
				}
			}
		});

		expect(screen.getAllByRole('button', { name: 'Connect' })).toHaveLength(2);
	});
});

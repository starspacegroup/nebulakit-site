<script lang="ts">
	import { page } from '$app/stores';
	import SharingMeta from '$lib/components/SharingMeta.svelte';
	import { fieldName } from '$lib/utils/form-fields';

	let password = '';
	let confirmPassword = '';
	let isLoading = false;
	let error = '';
	let done = false;

	// The link carries the token as ?token=...
	$: token = $page.url.searchParams.get('token') ?? '';

	// Site-unique field identifiers, like signup's.
	const passwordField = fieldName('password');
	const confirmPasswordField = fieldName('confirm-password');

	async function handleSubmit() {
		error = '';
		if (password !== confirmPassword) {
			error = 'The two passwords are not the same.';
			return;
		}
		isLoading = true;
		try {
			const response = await fetch('/api/auth/reset', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ token, password, confirmPassword })
			});
			const payload = await response.json().catch(() => ({}));
			if (!response.ok) {
				throw new Error(payload.message || 'The password was not changed. Try again.');
			}
			done = true;
		} catch (err) {
			error = err instanceof Error ? err.message : 'The password was not changed. Try again.';
		} finally {
			isLoading = false;
		}
	}
</script>

<SharingMeta title="Choose a new password" description="Choose a new password for your account" />

<div class="auth-page">
	<div class="auth-container">
		<div class="auth-header">
			<h1>Choose a new password</h1>
		</div>

		{#if done}
			<div class="notice-message" role="status">Password updated. You can sign in now.</div>
			<div class="auth-footer">
				<p><a href="/auth/login">Sign in</a></p>
			</div>
		{:else if !token}
			<div class="error-message" role="alert">
				This reset link is incomplete. <a href="/auth/forgot">Ask for a new one</a>.
			</div>
		{:else}
			<form on:submit|preventDefault={handleSubmit}>
				{#if error}
					<div class="error-message" role="alert">
						{error}
						<a href="/auth/forgot">Ask for a new link</a>
					</div>
				{/if}

				<div class="form-group">
					<label for={passwordField}>New password</label>
					<input
						id={passwordField}
						name={passwordField}
						type="password"
						bind:value={password}
						autocomplete="new-password"
						required
					/>
				</div>

				<div class="form-group">
					<label for={confirmPasswordField}>Confirm new password</label>
					<input
						id={confirmPasswordField}
						name={confirmPasswordField}
						type="password"
						bind:value={confirmPassword}
						autocomplete="new-password"
						required
					/>
				</div>

				<button type="submit" class="submit-button" disabled={isLoading}>
					{#if isLoading}
						Saving...
					{:else}
						Save new password
					{/if}
				</button>
			</form>
		{/if}
	</div>
</div>

<style>
	.auth-page {
		min-height: calc(100vh - 64px);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: var(--spacing-lg);
	}

	.auth-container {
		width: 100%;
		max-width: 400px;
		background: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
		padding: var(--spacing-xl);
	}

	.auth-header {
		text-align: center;
		margin-bottom: var(--spacing-xl);
	}

	.auth-header h1 {
		font-size: 1.875rem;
	}

	.form-group {
		margin-bottom: var(--spacing-md);
	}

	.form-group label {
		display: block;
		margin-bottom: var(--spacing-xs);
		font-weight: 500;
		color: var(--color-text);
	}

	.form-group input {
		width: 100%;
		padding: var(--spacing-sm) var(--spacing-md);
		background: var(--color-background);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
		color: var(--color-text);
		font-size: 1rem;
		transition: border-color var(--transition-fast);
	}

	.form-group input:focus {
		outline: none;
		border-color: var(--color-primary);
	}

	.error-message,
	.notice-message {
		padding: var(--spacing-sm) var(--spacing-md);
		border-radius: var(--radius-md);
		font-size: 0.875rem;
		margin-bottom: var(--spacing-md);
	}

	.error-message {
		background: color-mix(in srgb, var(--color-danger) 10%, transparent);
		border: 1px solid var(--color-error);
		color: var(--color-error);
	}

	.error-message a {
		color: inherit;
		text-decoration: underline;
	}

	.notice-message {
		background: var(--color-background);
		border: 1px solid var(--color-border);
		color: var(--color-text);
	}

	.submit-button {
		width: 100%;
		padding: var(--spacing-sm) var(--spacing-md);
		background: var(--color-primary-solid);
		color: var(--color-on-solid);
		border: none;
		border-radius: var(--radius-md);
		font-size: 1rem;
		font-weight: 500;
		cursor: pointer;
		transition: all var(--transition-fast);
	}

	.submit-button:hover:not(:disabled) {
		background: var(--color-primary-solid-hover);
	}

	.submit-button:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}

	.auth-footer {
		margin-top: var(--spacing-lg);
		text-align: center;
		font-size: 0.875rem;
	}

	.auth-footer a {
		color: var(--color-primary);
		font-weight: 500;
	}
</style>

<script lang="ts">
	import SharingMeta from '$lib/components/SharingMeta.svelte';
	import { fieldName } from '$lib/utils/form-fields';

	let email = '';
	let isLoading = false;
	let error = '';
	let sent = '';

	// Site-unique field identifier, like the login form's.
	const emailField = fieldName('email');

	async function handleSubmit() {
		error = '';
		isLoading = true;
		try {
			const response = await fetch('/api/auth/forgot', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ email })
			});
			const payload = await response.json().catch(() => ({}));
			if (!response.ok) {
				throw new Error(payload.message || 'The reset link was not sent. Try again.');
			}
			sent = payload.message || 'If that address has an account, a reset link is on its way.';
		} catch (err) {
			error = err instanceof Error ? err.message : 'The reset link was not sent. Try again.';
		} finally {
			isLoading = false;
		}
	}
</script>

<SharingMeta title="Reset your password" description="Ask for a link to choose a new password" />

<div class="auth-page">
	<div class="auth-container">
		<div class="auth-header">
			<h1>Reset your password</h1>
			<p>We will email you a link to choose a new one.</p>
		</div>

		{#if sent}
			<div class="notice-message" role="status">{sent}</div>
		{:else}
			<form on:submit|preventDefault={handleSubmit}>
				{#if error}
					<div class="error-message" role="alert">{error}</div>
				{/if}

				<div class="form-group">
					<label for={emailField}>Email</label>
					<input
						id={emailField}
						name={emailField}
						type="email"
						bind:value={email}
						placeholder="you@example.com"
						autocomplete="email"
						required
					/>
				</div>

				<button type="submit" class="submit-button" disabled={isLoading}>
					{#if isLoading}
						Sending...
					{:else}
						Send reset link
					{/if}
				</button>
			</form>
		{/if}

		<div class="auth-footer">
			<p><a href="/auth/login">Back to sign in</a></p>
		</div>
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
		margin-bottom: var(--spacing-xs);
		font-size: 1.875rem;
	}

	.auth-header p {
		color: var(--color-text-secondary);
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
		color: var(--color-text-secondary);
	}

	.auth-footer a {
		color: var(--color-primary);
		font-weight: 500;
	}
</style>

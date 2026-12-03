import { describe, expect, it } from 'vitest';
import type { KVNamespace } from '@cloudflare/workers-types';
import {
	FORGOT_NAMESPACE,
	MAX_ATTEMPTS,
	RESET_NAMESPACE,
	clearEmailFailures,
	clientAddress,
	isAddressThrottled,
	isThrottled,
	recordAddressAttempt,
	recordFailure
} from '../../src/lib/server/login-throttle';

function memoryKv(): KVNamespace {
	const store = new Map<string, string>();
	return {
		get: async (key: string) => store.get(key) ?? null,
		put: async (key: string, value: string) => void store.set(key, value),
		delete: async (key: string) => void store.delete(key)
	} as unknown as KVNamespace;
}

describe('login throttle', () => {
	it('closes after MAX_ATTEMPTS failures and opens again on success', async () => {
		const kv = memoryKv();
		for (let i = 0; i < MAX_ATTEMPTS; i++) {
			expect(await isThrottled(kv, '1.1.1.1', 'a@x.test')).toBe(false);
			await recordFailure(kv, '1.1.1.1', 'a@x.test');
		}
		expect(await isThrottled(kv, '1.1.1.1', 'a@x.test')).toBe(true);
		// Same address, other email: the address is spent.
		expect(await isThrottled(kv, '1.1.1.1', 'b@x.test')).toBe(true);
		// Other address, same email: the email is spent.
		expect(await isThrottled(kv, '2.2.2.2', 'A@X.test')).toBe(true);
		// Other address, other email: free.
		expect(await isThrottled(kv, '2.2.2.2', 'c@x.test')).toBe(false);

		await clearEmailFailures(kv, 'a@x.test');
		// Other address, same email: free again. The spent address stays spent.
		expect(await isThrottled(kv, '2.2.2.2', 'a@x.test')).toBe(false);
		expect(await isThrottled(kv, '1.1.1.1', 'b@x.test')).toBe(true);
	});

	it('gives an attacker no way round the lockout', async () => {
		const kv = memoryKv();
		// The attacker spends the address on guesses against a victim.
		for (let i = 0; i < MAX_ATTEMPTS; i++) {
			await recordFailure(kv, '6.6.6.6', 'victim@x.test');
		}
		// A good sign-in to the attacker's own account clears only that account.
		await clearEmailFailures(kv, 'mine@x.test');
		expect(await isThrottled(kv, '6.6.6.6', 'victim@x.test')).toBe(true);
		// Crafted "emails" cannot spell another counter's key.
		for (const crafted of ['ip:6.6.6.6', 'login_attempts:ip:6.6.6.6', 'reset-token:6.6.6.6']) {
			await clearEmailFailures(kv, crafted);
		}
		expect(await isThrottled(kv, '6.6.6.6', 'other@x.test')).toBe(true);
		// Case does not make a second budget.
		expect(await isThrottled(kv, '7.7.7.7', 'VICTIM@X.test')).toBe(true);
		// Spending the forgot or reset budgets does not open the sign-in one, and the
		// reverse: sign-in failures do not close the forgot form.
		for (let i = 0; i < MAX_ATTEMPTS; i++) {
			await recordFailure(kv, 'reset:5.5.5.5', 'reset:v@x.test', FORGOT_NAMESPACE);
			await recordFailure(kv, 'reset-token:5.5.5.5', 'reset-token:5.5.5.5', RESET_NAMESPACE);
		}
		expect(await isThrottled(kv, '5.5.5.5', 'v@x.test')).toBe(false);
		expect(await isThrottled(kv, 'reset:6.6.6.6', 'reset:victim@x.test', FORGOT_NAMESPACE)).toBe(
			false
		);
		// A good reset clears the sign-in email count, never the forgot or reset ones.
		await clearEmailFailures(kv, 'reset:v@x.test');
		expect(await isThrottled(kv, 'reset:5.5.5.5', 'reset:v@x.test', FORGOT_NAMESPACE)).toBe(true);
	});

	it('clears only the email count, and keeps sign-in, forgot and reset apart', async () => {
		const kv = memoryKv();
		for (let i = 0; i < MAX_ATTEMPTS; i++) {
			await recordFailure(kv, '1.1.1.1', 'a@x.test');
			await recordFailure(kv, '3.3.3.3', 'b@x.test', FORGOT_NAMESPACE);
		}
		// Forgot's counters do not reach the sign-in form, nor reset's.
		expect(await isThrottled(kv, '3.3.3.3', 'b@x.test')).toBe(false);
		expect(await isThrottled(kv, '3.3.3.3', 'b@x.test', RESET_NAMESPACE)).toBe(false);
		expect(await isThrottled(kv, '3.3.3.3', 'b@x.test', FORGOT_NAMESPACE)).toBe(true);

		await clearEmailFailures(kv, 'a@x.test');
		// The address still carries its failures; the account is free from another address.
		expect(await isThrottled(kv, '1.1.1.1', 'a@x.test')).toBe(true);
		expect(await isThrottled(kv, '2.2.2.2', 'a@x.test')).toBe(false);
	});

	it('address-only counting cannot be used to block a person', async () => {
		const kv = memoryKv();
		// An attacker asks for the victim's link from one address until it runs out.
		for (let i = 0; i < MAX_ATTEMPTS; i++) {
			await recordAddressAttempt(kv, '9.9.9.9', FORGOT_NAMESPACE);
		}
		expect(await isAddressThrottled(kv, '9.9.9.9', FORGOT_NAMESPACE)).toBe(true);
		// The victim, from their own address, is not refused: no count sits on the email.
		expect(await isAddressThrottled(kv, '8.8.8.8', FORGOT_NAMESPACE)).toBe(false);
		// The budget is apart from sign-in's.
		expect(await isThrottled(kv, '9.9.9.9', 'victim@x.test')).toBe(false);
	});

	it('fails open without KV, or when KV throws', async () => {
		expect(await isThrottled(undefined, 'ip', 'e')).toBe(false);
		await expect(recordFailure(undefined, 'ip', 'e')).resolves.toBeUndefined();
		await expect(clearEmailFailures(undefined, 'e')).resolves.toBeUndefined();
		const broken = {
			get: async () => {
				throw new Error('down');
			},
			put: async () => {
				throw new Error('down');
			},
			delete: async () => {
				throw new Error('down');
			}
		} as unknown as KVNamespace;
		expect(await isThrottled(broken, 'ip', 'e')).toBe(false);
		await expect(recordFailure(broken, 'ip', 'e')).resolves.toBeUndefined();
		await expect(clearEmailFailures(broken, 'e')).resolves.toBeUndefined();
	});

	it('reads the client address from Cloudflare headers', () => {
		const make = (h: Record<string, string>) => new Request('https://x.test', { headers: h });
		expect(clientAddress(make({ 'cf-connecting-ip': '9.9.9.9' }))).toBe('9.9.9.9');
		expect(clientAddress(make({ 'x-real-ip': '8.8.8.8' }))).toBe('8.8.8.8');
		expect(clientAddress(make({}))).toBe('unknown');
	});
});

/**
 * The account merge takes another account's password, so it is a second sign-in
 * form and shares the sign-in form's brake on guessing.
 */
import fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_ATTEMPTS } from '../../src/lib/server/login-throttle';

const verifyPassword = vi.fn(async (password: string) => password === 'right-password');

vi.mock('$lib/utils/passwords', () => ({
	verifyPassword: (password: string) => verifyPassword(password)
}));
vi.mock('$lib/services/account-merge', () => ({ mergeAccounts: vi.fn() }));
vi.mock('$lib/utils/user-auth-state', () => ({ getUserAuthState: vi.fn(async () => ({})) }));

function memoryKv() {
	const store = new Map<string, string>();
	return {
		get: async (key: string) => store.get(key) ?? null,
		put: async (key: string, value: string) => void store.set(key, value),
		delete: async (key: string) => void store.delete(key)
	};
}

async function merge(
	kv: ReturnType<typeof memoryKv>,
	{ email = 'victim@x.test', password = 'wrong', ip = '6.6.6.6', known = true } = {}
): Promise<number> {
	const { POST } = await import('../../src/routes/api/auth/merge/+server');
	const row = known ? { id: 'victim', email, password_hash: 'hash' } : null;
	try {
		const response = await POST({
			locals: { user: { id: 'attacker', email: 'attacker@x.test' } },
			platform: {
				env: { KV: kv, DB: { prepare: () => ({ bind: () => ({ first: async () => row }) }) } }
			},
			request: new Request('http://localhost/api/auth/merge', {
				method: 'POST',
				headers: { 'cf-connecting-ip': ip },
				body: JSON.stringify({ email, password })
			})
		} as any);
		return response.status;
	} catch (e) {
		return (e as { status: number }).status;
	}
}

describe('POST /api/auth/merge throttling', () => {
	beforeEach(() => verifyPassword.mockClear());

	it('refuses with 429, without checking the password, after too many wrong guesses', async () => {
		const kv = memoryKv();
		for (let i = 0; i < MAX_ATTEMPTS; i++) expect(await merge(kv)).toBe(401);
		verifyPassword.mockClear();
		expect(await merge(kv, { password: 'right-password' })).toBe(429);
		expect(verifyPassword).not.toHaveBeenCalled();
	});

	it('counts guesses at unknown accounts against the address', async () => {
		const kv = memoryKv();
		for (let i = 0; i < MAX_ATTEMPTS; i++) {
			expect(await merge(kv, { email: `n${i}@x.test`, known: false })).toBe(401);
		}
		expect(await merge(kv, { email: 'other@x.test' })).toBe(429);
	});

	it('shares one budget with the sign-in form', async () => {
		const { recordFailure } = await import('../../src/lib/server/login-throttle');
		const kv = memoryKv();
		for (let i = 0; i < MAX_ATTEMPTS; i++) {
			await recordFailure(kv as any, '1.1.1.1', 'victim@x.test');
		}
		expect(await merge(kv, { ip: '2.2.2.2' })).toBe(429);
	});

	it('clears the account count, not the address count, after a correct password', async () => {
		const kv = memoryKv();
		for (let i = 0; i < MAX_ATTEMPTS - 1; i++) await merge(kv);
		expect(await merge(kv, { password: 'right-password' })).toBe(200);
		expect(await merge(kv, { ip: '7.7.7.7' })).toBe(401);
		expect(await merge(kv)).toBe(401);
		expect(await merge(kv)).toBe(429);
	});

	it('never checks more than MAX_ATTEMPTS wrong passwords for one address or email', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.array(
					fc.record({
						ip: fc.constantFrom('1.1.1.1', '2.2.2.2'),
						email: fc.constantFrom('a@x.test', 'A@X.test', 'b@x.test'),
						known: fc.boolean()
					}),
					{ maxLength: 60 }
				),
				async (guesses) => {
					const kv = memoryKv();
					const failed = new Map<string, number>();
					for (const guess of guesses) {
						if ((await merge(kv, guess)) !== 401) continue;
						for (const key of [guess.ip, guess.email.toLowerCase()]) {
							failed.set(key, (failed.get(key) ?? 0) + 1);
						}
					}
					for (const n of failed.values()) expect(n).toBeLessThanOrEqual(MAX_ATTEMPTS);
				}
			)
		);
	});
});

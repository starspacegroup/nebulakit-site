import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { D1Database, KVNamespace } from '@cloudflare/workers-types';
import { createSqliteD1 } from '../helpers/sqlite-d1';
import { hashPassword, verifyPassword } from '../../src/lib/utils/passwords';
import { isThrottled, MAX_ATTEMPTS, recordFailure } from '../../src/lib/server/login-throttle';
import {
	consumeResetToken,
	createResetToken,
	RESET_TTL_SECONDS
} from '../../src/lib/server/password-reset';

const sent: Array<{ to: string; subject: string; text: string; template: string }> = [];

vi.mock('../../src/lib/server/email', () => ({
	sendEmailAfterResponse: vi.fn(async (_platform: unknown, email: (typeof sent)[number]) => {
		sent.push(email);
		return { ok: true, id: null };
	})
}));

function memoryKv() {
	const store = new Map<string, { value: string; ttl?: number }>();
	const kv = {
		get: async (key: string) => store.get(key)?.value ?? null,
		put: async (key: string, value: string, opts?: { expirationTtl?: number }) =>
			void store.set(key, { value, ttl: opts?.expirationTtl }),
		delete: async (key: string) => void store.delete(key)
	} as unknown as KVNamespace;
	return { kv, store };
}

async function call(
	handler: (event: never) => Promise<Response>,
	platform: unknown,
	body: unknown,
	path: string
) {
	try {
		const res = await handler({
			platform,
			request: new Request(`https://nebulakit.test${path}`, {
				method: 'POST',
				body: JSON.stringify(body),
				headers: { 'cf-connecting-ip': '9.9.9.9' }
			}),
			url: new URL(`https://nebulakit.test${path}`)
		} as never);
		return { status: res.status, body: await res.json() };
	} catch (err) {
		const e = err as { status: number; body: { message: string } };
		return { status: e.status, body: e.body };
	}
}

describe('reset tokens', () => {
	async function usersDb() {
		const db = createSqliteD1();
		await db
			.prepare("INSERT INTO users (id, email) VALUES ('u1','a@x.test'),('u2','b@x.test')")
			.run();
		return db;
	}

	it('stores only a hash, expires, and works once', async () => {
		const db = await usersDb();
		const token = (await createResetToken(db, 'u1')) as string;
		expect(token).toMatch(/^[0-9a-f]{64}$/);
		const row = await db
			.prepare('SELECT token_hash, expires_at FROM password_reset_tokens WHERE user_id = ?')
			.bind('u1')
			.first<{ token_hash: string; expires_at: number }>();
		expect(row!.token_hash).not.toContain(token);
		const left = row!.expires_at - Math.floor(Date.now() / 1000);
		expect(Math.abs(left - RESET_TTL_SECONDS)).toBeLessThanOrEqual(2);

		expect(await consumeResetToken(db, token)).toBe('u1');
		expect(await consumeResetToken(db, token)).toBeNull();
	});

	it('spends a link once even when two requests present it together', async () => {
		const db = await usersDb();
		const token = (await createResetToken(db, 'u1')) as string;
		const results = await Promise.all([consumeResetToken(db, token), consumeResetToken(db, token)]);
		expect(results.filter((r) => r === 'u1')).toHaveLength(1);
	});

	it('refuses an expired link', async () => {
		const db = await usersDb();
		const token = (await createResetToken(db, 'u1')) as string;
		await db.prepare('UPDATE password_reset_tokens SET expires_at = 1').run();
		expect(await consumeResetToken(db, token)).toBeNull();
		// The next request clears the expired row.
		await createResetToken(db, 'u2');
		const left = await db.prepare('SELECT user_id FROM password_reset_tokens').all();
		expect(left.results).toEqual([{ user_id: 'u2' }]);
	});

	it('keeps one live token per user: a newer link voids the older one', async () => {
		const db = await usersDb();
		const first = (await createResetToken(db, 'u1')) as string;
		const second = (await createResetToken(db, 'u1')) as string;
		expect(await consumeResetToken(db, first)).toBeNull();
		expect(await consumeResetToken(db, second)).toBe('u1');
		// A different user is untouched.
		const other = (await createResetToken(db, 'u2')) as string;
		expect(await consumeResetToken(db, other)).toBe('u2');
	});

	it('refuses malformed or unknown tokens and has no token without a database', async () => {
		const db = await usersDb();
		expect(await consumeResetToken(db, 'nope')).toBeNull();
		expect(await consumeResetToken(db, 'a'.repeat(64))).toBeNull();
		expect(await consumeResetToken(undefined, 'a'.repeat(64))).toBeNull();
		expect(await createResetToken(undefined, 'u1')).toBeNull();
	});
});

describe('forgot and reset endpoints', () => {
	let db: D1Database;
	let kv: KVNamespace;
	let platform: { env: { DB: D1Database; KV: KVNamespace } };

	let waits: number[];

	afterEach(() => {
		vi.restoreAllMocks();
	});

	beforeEach(async () => {
		sent.length = 0;
		// The forgot form holds each answer for a fixed time; run the wait at once and note it.
		waits = [];
		vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
			waits.push(ms ?? 0);
			fn();
			return 0;
		}) as never);
		db = createSqliteD1();
		kv = memoryKv().kv;
		platform = { env: { DB: db, KV: kv } };
		const hash = await hashPassword('Old-password-1!');
		await db
			.prepare(
				"INSERT INTO users (id, email, password_hash) VALUES ('u1','a@x.test',?),('u2','oauth@x.test',NULL)"
			)
			.bind(hash)
			.run();
		await db
			.prepare("INSERT INTO sessions (id, user_id, expires_at) VALUES ('s1','u1','2999-01-01')")
			.run();
	});

	it('mails a link for a password account and says the same for everyone else', async () => {
		const { POST } = await import('../../src/routes/api/auth/forgot/+server');
		const known = await call(POST as never, platform, { email: 'A@x.test' }, '/api/auth/forgot');
		const unknown = await call(
			POST as never,
			platform,
			{ email: 'who@x.test' },
			'/api/auth/forgot'
		);
		const oauthOnly = await call(
			POST as never,
			platform,
			{ email: 'oauth@x.test' },
			'/api/auth/forgot'
		);

		expect(known.status).toBe(200);
		expect(unknown).toEqual(known);
		expect(oauthOnly).toEqual(known);
		expect(sent).toHaveLength(1);
		expect(sent[0].to).toBe('a@x.test');
		expect(sent[0].template).toBe('password-reset');
		expect(sent[0].text).toMatch(/https:\/\/nebulakit\.test\/auth\/reset\?token=[0-9a-f]{64}/);
	});

	it('holds every answer to the same minimum time, whether or not the address has an account', async () => {
		const { POST } = await import('../../src/routes/api/auth/forgot/+server');
		await call(POST as never, platform, { email: 'a@x.test' }, '/api/auth/forgot');
		const known = waits.splice(0);
		await call(POST as never, platform, { email: 'who@x.test' }, '/api/auth/forgot');
		const unknown = waits.splice(0);
		await call(POST as never, platform, { email: 'oauth@x.test' }, '/api/auth/forgot');
		const oauthOnly = waits.splice(0);

		for (const w of [known, unknown, oauthOnly]) {
			expect(w).toHaveLength(1);
			// The work itself takes a few ms at most, so the hold is close to the whole floor.
			expect(w[0]).toBeGreaterThan(700);
			expect(w[0]).toBeLessThanOrEqual(800);
		}
	});

	it('validates input, needs a database and throttles repeats', async () => {
		const { POST } = await import('../../src/routes/api/auth/forgot/+server');
		expect((await call(POST as never, platform, {}, '/api/auth/forgot')).status).toBe(400);
		expect((await call(POST as never, {}, { email: 'a@x.test' }, '/api/auth/forgot')).status).toBe(
			500
		);
		let last = 0;
		for (let i = 0; i < 9; i++) {
			last = (await call(POST as never, platform, { email: 'a@x.test' }, '/api/auth/forgot'))
				.status;
		}
		expect(last).toBe(429);
	});

	it('sets the new password once, signs the user out everywhere, and refuses reuse', async () => {
		const forgot = await import('../../src/routes/api/auth/forgot/+server');
		const reset = await import('../../src/routes/api/auth/reset/+server');
		await call(forgot.POST as never, platform, { email: 'a@x.test' }, '/api/auth/forgot');
		const token = /token=([0-9a-f]{64})/.exec(sent[0].text)?.[1] as string;

		const body = { token, password: 'New-password-2!', confirmPassword: 'New-password-2!' };
		const ok = await call(reset.POST as never, platform, body, '/api/auth/reset');
		expect(ok.status).toBe(200);

		const row = await db
			.prepare('SELECT password_hash FROM users WHERE id = ?')
			.bind('u1')
			.first<{ password_hash: string }>();
		expect(await verifyPassword('New-password-2!', row!.password_hash)).toBe(true);
		const sessions = await db.prepare('SELECT id FROM sessions WHERE user_id = ?').bind('u1').all();
		expect(sessions.results).toHaveLength(0);

		const again = await call(reset.POST as never, platform, body, '/api/auth/reset');
		expect(again.status).toBe(400);
		expect(again.body.message).toMatch(/invalid or has expired/);
	});

	it('lifts a sign-in lockout so the new password works at once', async () => {
		const reset = await import('../../src/routes/api/auth/reset/+server');
		await db
			.prepare("INSERT INTO user_login_aliases (user_id, email) VALUES ('u1','alias@x.test')")
			.run();
		for (let i = 0; i < MAX_ATTEMPTS; i++) {
			await recordFailure(kv, '9.9.9.9', 'a@x.test');
			await recordFailure(kv, '9.9.9.9', 'alias@x.test');
		}
		expect(await isThrottled(kv, '8.8.8.8', 'a@x.test')).toBe(true);

		const token = (await createResetToken(db, 'u1')) as string;
		const body = { token, password: 'New-password-2!', confirmPassword: 'New-password-2!' };
		expect((await call(reset.POST as never, platform, body, '/api/auth/reset')).status).toBe(200);

		expect(await isThrottled(kv, '8.8.8.8', 'a@x.test')).toBe(false);
		expect(await isThrottled(kv, '8.8.8.8', 'alias@x.test')).toBe(false);
	});

	it('does not refill the client address budget: a reset is no way round the lockout', async () => {
		const reset = await import('../../src/routes/api/auth/reset/+server');
		// An attacker burns the sign-in budget for their address guessing at someone else.
		for (let i = 0; i < MAX_ATTEMPTS; i++) await recordFailure(kv, '9.9.9.9', 'victim@x.test');
		expect(await isThrottled(kv, '9.9.9.9', 'victim@x.test')).toBe(true);

		// Then resets their own account (they own that mailbox).
		const token = (await createResetToken(db, 'u1')) as string;
		const body = { token, password: 'New-password-2!', confirmPassword: 'New-password-2!' };
		expect((await call(reset.POST as never, platform, body, '/api/auth/reset')).status).toBe(200);

		// The address stays locked out of sign-in.
		expect(await isThrottled(kv, '9.9.9.9', 'other@x.test')).toBe(true);
	});

	it('bad reset tokens from one client do not close the page for another', async () => {
		const reset = await import('../../src/routes/api/auth/reset/+server');
		const bad = {
			token: 'a'.repeat(64),
			password: 'New-password-2!',
			confirmPassword: 'New-password-2!'
		};
		for (let i = 0; i < MAX_ATTEMPTS + 1; i++) {
			await call(reset.POST as never, platform, bad, '/api/auth/reset');
		}
		const token = (await createResetToken(db, 'u1')) as string;
		const res = await reset.POST({
			platform,
			request: new Request('https://nebulakit.test/api/auth/reset', {
				method: 'POST',
				body: JSON.stringify({ ...bad, token }),
				headers: { 'cf-connecting-ip': '7.7.7.7' }
			})
		} as never);
		expect(res.status).toBe(200);
	});

	it('sign-in failures cannot be aimed at the reset counters by choosing an email', async () => {
		const forgot = await import('../../src/routes/api/auth/forgot/+server');
		const reset = await import('../../src/routes/api/auth/reset/+server');
		// The sign-in form takes any string as an "email". These would land on the very
		// keys the reset page and the forgot form use, if those shared a namespace.
		for (let i = 0; i < MAX_ATTEMPTS; i++) {
			await recordFailure(kv, '1.1.1.1', 'reset-token:9.9.9.9');
			await recordFailure(kv, '1.1.1.1', 'reset:a@x.test');
		}
		const token = (await createResetToken(db, 'u1')) as string;
		const body = { token, password: 'New-password-2!', confirmPassword: 'New-password-2!' };
		expect((await call(reset.POST as never, platform, body, '/api/auth/reset')).status).toBe(200);
		expect(
			(await call(forgot.POST as never, platform, { email: 'a@x.test' }, '/api/auth/forgot')).status
		).toBe(200);
	});

	it('asking for links does not count against sign-in or the reset page', async () => {
		const forgot = await import('../../src/routes/api/auth/forgot/+server');
		for (let i = 0; i < MAX_ATTEMPTS; i++) {
			await call(forgot.POST as never, platform, { email: 'a@x.test' }, '/api/auth/forgot');
		}
		expect(await isThrottled(kv, '9.9.9.9', 'a@x.test')).toBe(false);
		expect(await isThrottled(kv, 'reset-token:9.9.9.9', 'reset-token:9.9.9.9')).toBe(false);
	});

	it('rejects bad input before spending the token', async () => {
		const reset = await import('../../src/routes/api/auth/reset/+server');
		const token = (await createResetToken(db, 'u1')) as string;
		const post = (b: object) => call(reset.POST as never, platform, b, '/api/auth/reset');

		expect((await post({ token })).status).toBe(400);
		expect(
			(await post({ token, password: 'New-password-2!', confirmPassword: 'other' })).body.message
		).toBe('The two passwords are not the same.');
		expect((await post({ token, password: 'a', confirmPassword: 'a' })).status).toBe(400);
		expect((await call(reset.POST as never, {}, { token }, '/api/auth/reset')).status).toBe(500);
		// The token survived all of that.
		expect(await consumeResetToken(db, token)).toBe('u1');
	});

	it('throttles a client that keeps sending bad tokens', async () => {
		const reset = await import('../../src/routes/api/auth/reset/+server');
		const body = {
			token: 'a'.repeat(64),
			password: 'New-password-2!',
			confirmPassword: 'New-password-2!'
		};
		let last = 0;
		for (let i = 0; i < 9; i++) {
			last = (await call(reset.POST as never, platform, body, '/api/auth/reset')).status;
		}
		expect(last).toBe(429);
	});
});

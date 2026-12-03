/**
 * A brake on password guessing.
 *
 * `/api/auth/login` is the first unauthenticated, unmetered, CPU-heavy endpoint in
 * the app: every attempt runs 100,000 rounds of PBKDF2 (the most Workers allows). Without a brake that is both
 * a credential-stuffing target and a way to spend our CPU budget for free, so the
 * two are counted together.
 *
 * Deliberately modest. It counts failures in KV against the client IP *and* the
 * email being tried, so one attacker cannot lock out a real user by hammering their
 * address from elsewhere — the IP runs out of attempts first. KV is eventually
 * consistent, so a distributed attacker can squeeze extra tries through the window;
 * that is accepted. This raises the cost of guessing, it is not an authorisation
 * boundary, and it fails *open* when KV is unavailable rather than locking everyone
 * out of a working app.
 */

import type { KVNamespace } from '@cloudflare/workers-types';

/** Failures tolerated per identifier before the window closes. */
export const MAX_ATTEMPTS = 8;

/** How long a failing identifier stays counted, in seconds. */
export const WINDOW_SECONDS = 15 * 60;

/**
 * Key namespaces. The sign-in form accepts any string as an "email", so a caller
 * could pick one that spells another counter's key. Each user of this brake keeps
 * to its own namespace, and no value typed into one can reach another's counters.
 */
export const LOGIN_NAMESPACE = 'login_attempts';
export const RESET_NAMESPACE = 'reset_attempts';
export const FORGOT_NAMESPACE = 'forgot_attempts';

function keyFor(namespace: string, scope: string, value: string): string {
	return `${namespace}:${scope}:${value.toLowerCase()}`;
}

/** The client address, as far as Cloudflare will tell us. */
export function clientAddress(request: Request): string {
	return request.headers.get('cf-connecting-ip') || request.headers.get('x-real-ip') || 'unknown';
}

async function count(kv: KVNamespace, key: string): Promise<number> {
	const raw = await kv.get(key);
	const parsed = Number(raw);
	return Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * Whether this attempt should be refused outright. Never throws: a KV outage must
 * not take login down with it.
 */
export async function isThrottled(
	kv: KVNamespace | undefined,
	ip: string,
	email: string,
	namespace: string = LOGIN_NAMESPACE
): Promise<boolean> {
	if (!kv) return false;
	try {
		const [byIp, byEmail] = await Promise.all([
			count(kv, keyFor(namespace, 'ip', ip)),
			count(kv, keyFor(namespace, 'email', email))
		]);
		return byIp >= MAX_ATTEMPTS || byEmail >= MAX_ATTEMPTS;
	} catch {
		return false;
	}
}

/**
 * Address-only check, for forms where a count against the *target* would let one
 * person block another (the forgot form: typing a victim's email until their budget
 * is spent would stop them asking for a link). Only the caller's own address pays.
 */
export async function isAddressThrottled(
	kv: KVNamespace | undefined,
	ip: string,
	namespace: string
): Promise<boolean> {
	if (!kv) return false;
	try {
		return (await count(kv, keyFor(namespace, 'ip', ip))) >= MAX_ATTEMPTS;
	} catch {
		return false;
	}
}

/** Record one attempt against the caller's address only. */
export async function recordAddressAttempt(
	kv: KVNamespace | undefined,
	ip: string,
	namespace: string
): Promise<void> {
	if (!kv) return;
	try {
		const key = keyFor(namespace, 'ip', ip);
		await kv.put(key, String((await count(kv, key)) + 1), { expirationTtl: WINDOW_SECONDS });
	} catch {
		// Best effort.
	}
}

/** Record a failed attempt against both identifiers. */
export async function recordFailure(
	kv: KVNamespace | undefined,
	ip: string,
	email: string,
	namespace: string = LOGIN_NAMESPACE
): Promise<void> {
	if (!kv) return;
	try {
		await Promise.all(
			[keyFor(namespace, 'ip', ip), keyFor(namespace, 'email', email)].map(async (key) => {
				const next = (await count(kv, key)) + 1;
				// The TTL is refreshed on every failure, so sustained guessing keeps the
				// window shut rather than sliding out from under itself.
				await kv.put(key, String(next), { expirationTtl: WINDOW_SECONDS });
			})
		);
	} catch {
		// Best effort. A missed count is not worth failing the request over.
	}
}

/**
 * Forget the failures counted against one email, and only that. The caller proved
 * it controls the mailbox; that says nothing about the client address, so the IP
 * counter stays. Clearing it would let anyone with an account of their own reset
 * their guessing budget against other people's.
 */
export async function clearEmailFailures(
	kv: KVNamespace | undefined,
	email: string
): Promise<void> {
	if (!kv) return;
	try {
		await kv.delete(keyFor(LOGIN_NAMESPACE, 'email', email));
	} catch {
		// A stale counter expires on its own.
	}
}


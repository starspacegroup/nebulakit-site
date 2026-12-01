/**
 * Password reset tokens.
 *
 * A token is 32 random bytes, hex encoded, mailed to the account's address as a
 * link. Only its SHA-256 is stored (in KV, under `pwreset:<hash>`), with a
 * one-hour expiry, so a leaked KV listing presents nothing a link could use.
 * A token works once: `consumeResetToken` deletes it before it returns.
 *
 * No migration: the token is short-lived state, not a record. When KV is
 * missing, no token is issued and nobody can reset by email (the caller says
 * nothing different to the visitor, so the form cannot be used to probe).
 */

import type { KVNamespace } from '@cloudflare/workers-types';

/** How long a link works, in seconds. */
export const RESET_TTL_SECONDS = 60 * 60;

const PREFIX = 'pwreset:';
/** Points from a user to the key of their one live token. */
const USER_PREFIX = 'pwreset-user:';

function toHex(bytes: Uint8Array): string {
	return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function digest(token: string): Promise<string> {
	const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
	return toHex(new Uint8Array(hash));
}

/** A fresh token for this user, or null when there is nowhere to keep it. */
export async function createResetToken(
	kv: KVNamespace | undefined,
	userId: string
): Promise<string | null> {
	if (!kv) return null;
	const token = toHex(crypto.getRandomValues(new Uint8Array(32)));
	const key = PREFIX + (await digest(token));
	// One live link per user: a new request voids the older one, so a link that
	// leaked from an old mailbox stops working the moment the owner asks again.
	const pointer = USER_PREFIX + userId;
	const previous = await kv.get(pointer);
	if (previous) await kv.delete(previous);
	await kv.put(key, userId, { expirationTtl: RESET_TTL_SECONDS });
	await kv.put(pointer, key, { expirationTtl: RESET_TTL_SECONDS });
	return token;
}

/** The user id the token belongs to; the token is spent by this call. Null when unknown or expired. */
export async function consumeResetToken(
	kv: KVNamespace | undefined,
	token: string
): Promise<string | null> {
	if (!kv || !/^[0-9a-f]{64}$/.test(token)) return null;
	const key = PREFIX + (await digest(token));
	const userId = await kv.get(key);
	if (!userId) return null;
	await kv.delete(key);
	await kv.delete(USER_PREFIX + userId);
	return userId;
}

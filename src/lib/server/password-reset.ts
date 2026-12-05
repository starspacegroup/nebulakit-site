/**
 * Password reset tokens.
 *
 * A token is 32 random bytes, hex encoded, mailed to the account's address as a
 * link. Only its SHA-256 is stored (table `password_reset_tokens`, migration
 * 0036), with a one-hour expiry, so a leaked copy of the table presents nothing
 * a link could use. One live token per account: the table is keyed by user.
 *
 * A token works once, and `consumeResetToken` spends it in one statement
 * (`DELETE ... RETURNING`). Two requests with the same link cannot both
 * succeed, which a read followed by a delete would allow.
 */

import type { D1Database } from '@cloudflare/workers-types';

/** How long a link works, in seconds. */
export const RESET_TTL_SECONDS = 60 * 60;

/** Expired rows removed on each new request, so the table does not grow. */
const PURGE_LIMIT = 100;

function toHex(bytes: Uint8Array): string {
	return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function digest(token: string): Promise<string> {
	const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
	return toHex(new Uint8Array(hash));
}

function nowSeconds(): number {
	return Math.floor(Date.now() / 1000);
}

/** A fresh token for this user, or null when there is no database. */
export async function createResetToken(
	db: D1Database | undefined,
	userId: string
): Promise<string | null> {
	if (!db) return null;
	const token = toHex(crypto.getRandomValues(new Uint8Array(32)));
	const now = nowSeconds();
	// One live link per user: a new request replaces the older one, so a link that
	// leaked from an old mailbox stops working the moment the owner asks again.
	await db.batch([
		db
			.prepare(
				`DELETE FROM password_reset_tokens WHERE rowid IN (
				   SELECT rowid FROM password_reset_tokens WHERE expires_at <= ? LIMIT ${PURGE_LIMIT})`
			)
			.bind(now),
		db
			.prepare(
				`INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)
				 ON CONFLICT(user_id) DO UPDATE SET token_hash = excluded.token_hash, expires_at = excluded.expires_at`
			)
			.bind(userId, await digest(token), now + RESET_TTL_SECONDS)
	]);
	return token;
}

/** The user id the token belongs to; the token is spent by this call. Null when unknown or expired. */
export async function consumeResetToken(
	db: D1Database | undefined,
	token: string
): Promise<string | null> {
	if (!db || !/^[0-9a-f]{64}$/.test(token)) return null;
	const row = await db
		.prepare(
			'DELETE FROM password_reset_tokens WHERE token_hash = ? AND expires_at > ? RETURNING user_id'
		)
		.bind(await digest(token), nowSeconds())
		.first<{ user_id: string }>();
	return row?.user_id ?? null;
}

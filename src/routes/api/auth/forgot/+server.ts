import { notice } from '$lib/emails/templates';
import { sendEmailAfterResponse } from '$lib/server/email';
import {
	clientAddress,
	isAddressThrottled,
	recordAddressAttempt,
	FORGOT_NAMESPACE
} from '$lib/server/login-throttle';
import { createResetToken, RESET_TTL_SECONDS } from '$lib/server/password-reset';
import { site } from '$lib/site.config';
import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

/** The same answer for every address, so the form cannot be used to find accounts. */
const REPLY = {
	success: true,
	message: 'If that address has an account with a password, a reset link is on its way.'
};

/**
 * Every answer leaves after at least this long. An address with an account does extra
 * work (a token write, a message to queue); without a floor the response time tells
 * a caller which addresses have one.
 */
const MIN_RESPONSE_MS = 800;

async function holdUntil(started: number): Promise<void> {
	const wait = MIN_RESPONSE_MS - (Date.now() - started);
	if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
}

export const POST: RequestHandler = async ({ platform, request, url }) => {
	const started = Date.now();
	if (!platform?.env?.DB) {
		throw error(500, 'Database not available');
	}

	const body = await request.json().catch(() => ({}));
	const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
	if (!email) {
		throw error(400, 'Email is required.');
	}

	// Every request counts, not only failures: each one can send a message.
	const kv = platform.env.KV;
	// Its own counters, apart from sign-in: a visitor locked out of sign-in is exactly
	// who needs this form, and asking for links must not lock them out further.
	// Counted by the caller's address only, never by the email typed: a count against
	// the email would let anyone type a victim's address until the victim is refused.
	// (A reset link is single-live per account, so repeat requests do not stack links.)
	const ip = clientAddress(request);
	if (await isAddressThrottled(kv, ip, FORGOT_NAMESPACE)) {
		throw error(429, 'Too many attempts. Try again in a few minutes.');
	}
	await recordAddressAttempt(kv, ip, FORGOT_NAMESPACE);

	const user = await platform.env.DB.prepare(
		`SELECT u.id, u.email
		 FROM users u
		 LEFT JOIN user_login_aliases ula ON ula.user_id = u.id
		 WHERE (lower(u.email) = lower(?) OR lower(ula.email) = lower(?))
		   AND u.password_hash IS NOT NULL
		 LIMIT 1`
	)
		.bind(email, email)
		.first<{ id: string; email: string }>();

	if (user) {
		const token = await createResetToken(platform.env.DB, user.id);
		if (token) {
			const minutes = Math.round(RESET_TTL_SECONDS / 60);
			const rendered = notice({
				subject: `Reset your ${site.name} password`,
				heading: 'Reset your password',
				paragraphs: [
					`Someone asked to reset the password for your ${site.name} account. Use the button below to choose a new one. The link works once and expires in ${minutes} minutes.`,
					'If you did not ask for this, ignore this message. Your password stays as it is.'
				],
				cta: { label: 'Choose a new password', href: `${url.origin}/auth/reset?token=${token}` }
			});
			await sendEmailAfterResponse(platform, {
				to: email,
				...rendered,
				template: 'password-reset'
			});
		}
	}

	await holdUntil(started);
	return json(REPLY);
};

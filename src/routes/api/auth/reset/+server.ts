import {
	clearEmailFailures,
	clientAddress,
	isThrottled,
	recordFailure,
	RESET_NAMESPACE
} from '$lib/server/login-throttle';
import { consumeResetToken } from '$lib/server/password-reset';
import { hashPassword, validatePassword } from '$lib/utils/passwords';
import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ platform, request }) => {
	if (!platform?.env?.DB) {
		throw error(500, 'Database not available');
	}

	const body = await request.json().catch(() => ({}));
	const token = typeof body.token === 'string' ? body.token : '';
	const password = typeof body.password === 'string' ? body.password : '';
	const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';

	if (!token || !password || !confirmPassword) {
		throw error(400, 'Token, password and confirmation are required.');
	}
	if (password !== confirmPassword) {
		throw error(400, 'The two passwords are not the same.');
	}
	const passwordValidationError = validatePassword(password);
	if (passwordValidationError) {
		throw error(400, passwordValidationError);
	}

	// Guessing tokens is hopeless at 256 bits, but the hashing below is not free.
	const kv = platform.env.KV;
	const ip = clientAddress(request);
	// Its own counters: a visitor locked out of sign-in is exactly who needs this page.
	// The second counter is per client too: a shared one would let anyone shut the
	// page for everybody with a few bad tokens.
	const resetIp = `reset-token:${ip}`;
	if (await isThrottled(kv, resetIp, resetIp, RESET_NAMESPACE)) {
		throw error(429, 'Too many attempts. Try again in a few minutes.');
	}

	const userId = await consumeResetToken(platform.env.DB, token);
	if (!userId) {
		await recordFailure(kv, resetIp, resetIp, RESET_NAMESPACE);
		throw error(400, 'This reset link is invalid or has expired. Ask for a new one.');
	}

	const passwordHash = await hashPassword(password);
	await platform.env.DB.batch([
		platform.env.DB.prepare(
			'UPDATE users SET password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
		).bind(passwordHash, userId),
		// Whoever held the old password, or a session made with it, is signed out.
		platform.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId)
	]);

	// Someone who forgot their password has usually failed to sign in a few times
	// first. Without this they would reset it and still be turned away as throttled.
	const addresses = await platform.env.DB.prepare(
		`SELECT email FROM users WHERE id = ?
		 UNION SELECT email FROM user_login_aliases WHERE user_id = ?`
	)
		.bind(userId, userId)
		.all<{ email: string }>();
	for (const row of addresses.results ?? []) {
		await clearEmailFailures(kv, row.email);
	}

	return json({ success: true, message: 'Password updated. You can sign in now.' });
};

import { clientAddress, isThrottled, recordFailure } from '$lib/server/login-throttle';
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
		throw error(400, 'Passwords do not match.');
	}
	const passwordValidationError = validatePassword(password);
	if (passwordValidationError) {
		throw error(400, passwordValidationError);
	}

	// Guessing tokens is hopeless at 256 bits, but the hashing below is not free.
	const kv = platform.env.KV;
	const ip = clientAddress(request);
	if (await isThrottled(kv, ip, 'reset-token')) {
		throw error(429, 'Too many attempts. Try again in a few minutes.');
	}

	const userId = await consumeResetToken(kv, token);
	if (!userId) {
		await recordFailure(kv, ip, 'reset-token');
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

	return json({ success: true, message: 'Password updated. You can sign in now.' });
};

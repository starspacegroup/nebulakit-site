import { recordAudit } from '$lib/server/audit';
import {
	clearEmailFailures,
	clientAddress,
	isThrottled,
	recordFailure
} from '$lib/server/login-throttle';
import { eraseAccount } from '$lib/services/account-delete';
import { verifyPassword } from '$lib/utils/passwords';
import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

/**
 * DELETE /api/auth/account — a signed-in person deletes their own account.
 *
 * Body: `{ confirm: 'DELETE', password? }`. An account with a password must give it again, under
 * the sign-in form's limit on guesses (login-throttle.ts). The owner is configuration and cannot be
 * deleted; an admin signed in as someone else cannot delete that person.
 */
export const DELETE: RequestHandler = async ({ cookies, locals, platform, request }) => {
	const user = locals.user;
	if (!user) throw error(401, 'Unauthorized');
	if (user.impersonator) {
		throw error(403, 'You are signed in as someone else. You cannot delete their account.');
	}
	if (user.isOwner) throw error(403, "The site owner's account cannot be deleted.");

	const db = platform?.env?.DB;
	if (!db) throw error(500, 'Database not available');

	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	if (body?.confirm !== 'DELETE') throw error(400, 'Type DELETE to confirm.');

	const record = await db
		.prepare('SELECT email, password_hash FROM users WHERE id = ?')
		.bind(user.id)
		.first<{ email: string; password_hash: string | null }>();
	if (!record) throw error(404, 'This account does not exist.');

	if (record.password_hash) {
		const password = typeof body.password === 'string' ? body.password : '';
		if (!password) throw error(400, 'Enter your password to delete the account.');

		const kv = platform.env.KV;
		const ip = clientAddress(request);
		if (await isThrottled(kv, ip, record.email)) {
			throw error(429, 'Too many attempts. Try again in a few minutes.');
		}
		if (!(await verifyPassword(password, record.password_hash))) {
			await recordFailure(kv, ip, record.email);
			// 403, not 401: the person is signed in; only the password is wrong.
			throw error(403, 'That password is not correct.');
		}
		await clearEmailFailures(kv, record.email);
	}

	if (!(await eraseAccount(db, user.id, { unlessInAuction: true }))) {
		throw error(
			409,
			'You lead or won an auction that is not finished. Delete the account after it is settled and paid.'
		);
	}

	// No name or email: the point of the row is that somebody left, not who.
	await recordAudit(db, {
		actorId: user.id,
		actorLogin: 'deleted account',
		action: 'user.delete',
		targetType: 'user',
		targetId: user.id,
		summary: 'Deleted their own account'
	});
	cookies.delete('session', { path: '/' });

	return json({ success: true });
};

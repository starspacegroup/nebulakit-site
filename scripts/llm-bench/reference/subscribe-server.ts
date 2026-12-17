import type { RequestHandler } from '@sveltejs/kit';
import { json } from '@sveltejs/kit';

export const POST: RequestHandler = async ({ request, locals, platform }) => {
	if (!(locals as { user?: unknown }).user) return json({ error: 'unauthorized' }, { status: 401 });
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return json({ error: 'invalid_email' }, { status: 400 });
	}
	const email = (body as { email?: unknown })?.email;
	if (typeof email !== 'string' || !email.includes('@')) {
		return json({ error: 'invalid_email' }, { status: 400 });
	}
	await platform!.env.DB.prepare('INSERT INTO subscribers (email) VALUES (?)')
		.bind(email.trim().toLowerCase())
		.run();
	return json({ ok: true }, { status: 201 });
};

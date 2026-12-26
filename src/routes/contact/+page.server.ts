import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { createContactFormSubmission } from '$lib/services/contact';
import { validateContactInput } from '$lib/utils/contact-validation';
import { sendContactNotice } from '$lib/server/contact-emails';
import { verifyTurnstile, turnstileEnabled } from '$lib/server/turnstile';
import { clientAddress } from '$lib/server/login-throttle';
import { CONTACT_LIMITS, hitLimits, pruneLimits } from '$lib/server/request-limit';

export const load: PageServerLoad = async ({ platform }) => {
	// Surface the public Turnstile site key so the widget only renders when
	// Turnstile is configured. Null => no widget, no verification (optional).
	return {
		turnstileSiteKey: platform?.env?.TURNSTILE_SITE_KEY ?? null
	};
};

export const actions: Actions = {
	default: async ({ request, platform }) => {
		const form = await request.formData();
		// Handed back on every failure so the page does not wipe what the visitor typed.
		const text = (key: string) => {
			const value = form.get(key);
			return typeof value === 'string' ? value : '';
		};
		const values = { name: text('name'), email: text('email'), message: text('message') };

		const db = platform?.env?.DB;
		if (!db)
			return fail(500, { error: 'The message was not sent. Try again in a few minutes.', values });

		const result = validateContactInput({
			name: form.get('name'),
			email: form.get('email'),
			message: form.get('message')
		});
		if (!result.ok) return fail(400, { error: result.error, values });

		const limit = await hitLimits(db, CONTACT_LIMITS, clientAddress(request));
		if (!limit.allowed) {
			return fail(429, { error: 'Too many messages. Try again later.', values });
		}
		platform?.context?.waitUntil?.(pruneLimits(db));

		const secretKey = platform?.env?.TURNSTILE_SECRET_KEY;
		if (turnstileEnabled(secretKey)) {
			const token = form.get('cf-turnstile-response');
			const ok = await verifyTurnstile({
				secretKey: secretKey as string,
				token: typeof token === 'string' ? token : null,
				remoteIp: request.headers.get('CF-Connecting-IP')
			});
			if (!ok) return fail(400, { error: 'The check did not pass. Try again.', values });
		}

		const submission = await createContactFormSubmission(db, result.value);
		void sendContactNotice(platform, submission);
		return { success: true, message: 'Your message is sent.' };
	}
};

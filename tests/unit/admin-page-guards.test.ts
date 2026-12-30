/**
 * Every admin page load and form action checks the caller itself.
 *
 * The layout's redirect is not enough: a client can ask `__data.json` for the page's data alone
 * (`x-sveltekit-invalidated`), and then the layout load does not run. So each handler under
 * src/routes/admin is called here with no user and with a plain user. It must refuse, or at least
 * finish without reaching a binding (a load that only reads through a guarded API does that).
 */
import { describe, expect, it } from 'vitest';

type Handler = (event: never) => unknown;
interface PageModule {
	load?: Handler;
	actions?: Record<string, Handler>;
}

const modules = import.meta.glob<PageModule>('../../src/routes/admin/**/+page.server.ts');

const CALLERS = {
	'a signed-out visitor': undefined,
	'a signed-in non-admin': { id: 'u1', login: 'u1', role: 'user', isOwner: false, isAdmin: false }
};

/** Call one handler and report whether it touched `platform`. */
async function reachesBindings(handler: Handler, user: unknown): Promise<boolean> {
	let touched = false;
	const event = {
		locals: { user },
		// Handlers destructure `platform` in their signature, so only reading `env` counts.
		platform: {
			get env() {
				touched = true;
				return {};
			}
		},
		params: { id: 'x', slug: 'x', type: 'x' },
		url: new URL('https://example.test/admin'),
		request: new Request('https://example.test/admin', { method: 'POST', body: new FormData() }),
		cookies: { get: () => undefined, set: () => {}, delete: () => {} },
		fetch: async () => new Response('{}', { status: 401 }),
		parent: async () => ({ timeZone: 'UTC' }),
		depends: () => {},
		setHeaders: () => {}
	};
	try {
		await handler(event as never);
	} catch {
		// A refusal (401, 403, redirect) or a 404 from the refused API read.
	}
	return touched;
}

describe('admin pages check the caller themselves', () => {
	it('finds the admin pages', () => {
		expect(Object.keys(modules).length).toBeGreaterThan(25);
	});

	for (const [path, load] of Object.entries(modules)) {
		const name = path.replace('../../src/routes/', '');
		it(name, async () => {
			const page = await load();
			const handlers = Object.entries({
				...(page.load ? { load: page.load } : {}),
				...page.actions
			});
			const open: string[] = [];
			for (const [caller, user] of Object.entries(CALLERS)) {
				for (const [handlerName, handler] of handlers) {
					if (await reachesBindings(handler, user)) open.push(`${handlerName} for ${caller}`);
				}
			}
			expect(open).toEqual([]);
		});
	}
});

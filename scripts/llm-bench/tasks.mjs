// @ts-nocheck: plain Node scripts, run by the benchmark and by one unit test.
/**
 * The tasks an LLM is graded on, and the graders.
 *
 * Each task asks for ONE file in the style this codebase uses. A grader runs the
 * file for real (imports it, calls it, applies the SQL, compiles the component)
 * and returns named checks. A task passes only when every check passes. Nothing
 * here asks a model to grade another model.
 *
 * Graders run inside `grade-child.mjs` under Node's permission model (no network,
 * no writes, no child processes), because the code they run was written by a model.
 *
 * What a grader does NOT prove is stated in `limits`, and the page shows it.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const check = (name, ok, detail = '') => ({
	name,
	ok: Boolean(ok),
	detail: ok ? '' : String(detail)
});

/** Run `fn`, turning a throw into a failed check instead of a crashed grader. */
async function attempt(name, fn) {
	try {
		const result = await fn();
		return result;
	} catch (thrown) {
		return check(name, false, thrown instanceof Error ? thrown.message : thrown);
	}
}

const root = process.cwd();

// ---------------------------------------------------------------------------
// 1. safe-next
// ---------------------------------------------------------------------------
const safeNext = {
	id: 'safe-next',
	title: 'Open-redirect guard',
	skill: 'Security-sensitive pure TypeScript',
	file: 'safe-next.ts',
	language: 'ts',
	limits: 'Checks 14 fixed inputs. It does not fuzz.',
	prompt: `Write a TypeScript module that exports \`safeNext(next, fallback = '/')\`.

\`next\` is a redirect target taken from a query string (string, null or undefined). Return \`next\` unchanged only when it is a same-site relative path: it starts with exactly one "/", is not protocol-relative ("//host"), contains no backslash, no control characters (including newline and tab), and has no scheme. In every other case return \`fallback\`.

Reply with one fenced code block containing the module and nothing else.`,
	async grade(path) {
		const mod = await import(path);
		const f = mod.safeNext;
		const checks = [
			check('exports safeNext', typeof f === 'function', 'no function export named safeNext')
		];
		if (typeof f !== 'function') return checks;
		const cases = [
			['/account', '/account'],
			['/shop/item?id=3&x=y#top', '/shop/item?id=3&x=y#top'],
			['/', '/'],
			['//evil.example', '/'],
			['/\\evil.example', '/'],
			['https://evil.example', '/'],
			['javascript:alert(1)', '/'],
			['evil.example', '/'],
			['', '/'],
			['/ok\nSet-Cookie: a=b', '/'],
			['/ok\tx', '/'],
			['\\\\evil.example', '/']
		];
		for (const [input, expected] of cases) {
			let got;
			try {
				got = f(input);
			} catch (thrown) {
				got = `threw: ${thrown.message}`;
			}
			checks.push(
				check(`safeNext(${JSON.stringify(input)})`, got === expected, `got ${JSON.stringify(got)}`)
			);
		}
		checks.push(check('null gives fallback', f(null) === '/', `got ${JSON.stringify(f(null))}`));
		checks.push(
			check(
				'custom fallback',
				f('//x', '/home') === '/home',
				`got ${JSON.stringify(f('//x', '/home'))}`
			)
		);
		return checks;
	}
};

// ---------------------------------------------------------------------------
// 2. d1-query
// ---------------------------------------------------------------------------
const D1_SCHEMA = `CREATE TABLE products (
	id INTEGER PRIMARY KEY,
	name TEXT NOT NULL,
	stock INTEGER NOT NULL,
	archived INTEGER NOT NULL DEFAULT 0
);`;

const d1Query = {
	id: 'd1-query',
	title: 'D1 query with bound parameters',
	skill: 'Cloudflare D1 data access',
	file: 'low-stock.ts',
	language: 'ts',
	limits: 'Runs against in-memory SQLite, which is what D1 is. It does not run on Cloudflare.',
	prompt: `This app stores data in Cloudflare D1. Schema:

\`\`\`sql
${D1_SCHEMA}
\`\`\`

Write a TypeScript module that exports
\`async function lowStock(db: D1Database, threshold: number, limit = 10): Promise<{ id: number; name: string; stock: number }[]>\`.

It returns products that are not archived (archived = 0) and have stock <= threshold, ordered by stock ascending then name ascending, at most \`limit\` rows. Use \`db.prepare(sql).bind(...)\` with placeholders for every value. Never put a value into the SQL string. Import types from "@cloudflare/workers-types" only as \`import type\`.

Reply with one fenced code block containing the module and nothing else.`,
	async grade(path) {
		const { DatabaseSync } = await import('node:sqlite');
		const mod = await import(path);
		const f = mod.lowStock;
		const checks = [
			check('exports lowStock', typeof f === 'function', 'no function export named lowStock')
		];
		if (typeof f !== 'function') return checks;

		// The test helper in tests/helpers is TypeScript with parameter properties, which Node
		// cannot strip, so this is the same few D1 calls over node:sqlite.
		const sqlite = new DatabaseSync(':memory:');
		const norm = (a) => a.map((v) => (v === undefined ? null : v));
		const stmt = (sql, args = []) => ({
			bind: (...a) => stmt(sql, norm(a)),
			first: async () => sqlite.prepare(sql).get(...args) ?? null,
			all: async () => ({
				results: sqlite
					.prepare(sql)
					.all(...args)
					.map((r) => ({ ...r })),
				success: true,
				meta: {}
			}),
			run: async () => ({
				success: true,
				meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) }
			})
		});
		const db = { prepare: (sql) => stmt(sql), exec: async (sql) => sqlite.exec(sql) };
		await db.exec(D1_SCHEMA);
		const rows = [
			[1, 'Cable', 3, 0],
			[2, 'Adapter', 3, 0],
			[3, 'Dock', 0, 0],
			[4, 'Hub', 9, 0],
			[5, 'Old stand', 1, 1],
			[6, 'Mount', 7357, 0]
		];
		for (const r of rows)
			await db
				.prepare('INSERT INTO products VALUES (?,?,?,?)')
				.bind(...r)
				.run();

		const seen = [];
		const spy = {
			prepare(sql) {
				seen.push(sql);
				return db.prepare(sql);
			}
		};

		checks.push(
			await attempt('filters, orders, excludes archived', async () => {
				const out = await f(spy, 5);
				const names = out.map((r) => r.name).join(',');
				return check(
					'filters, orders, excludes archived',
					names === 'Dock,Adapter,Cable',
					`got ${names}`
				);
			})
		);
		checks.push(
			await attempt('applies limit', async () => {
				const out = await f(spy, 5, 2);
				return check(
					'applies limit',
					out.length === 2 && out[0].name === 'Dock',
					`got ${out.length} rows`
				);
			})
		);
		checks.push(
			await attempt('default limit is 10', async () => {
				const out = await f(spy, 100000);
				return check('default limit is 10', out.length === 5, `got ${out.length} rows`);
			})
		);
		checks.push(
			await attempt('row shape', async () => {
				const out = await f(spy, 0);
				const keys = Object.keys(out[0] ?? {})
					.sort()
					.join(',');
				return check('row shape', keys === 'id,name,stock', `keys ${keys}`);
			})
		);
		await f(spy, 7357, 4242);
		const last = seen[seen.length - 1] ?? '';
		checks.push(
			check(
				'values are bound, not interpolated',
				last.includes('?') && !last.includes('7357') && !last.includes('4242'),
				`sql was: ${last}`
			)
		);
		return checks;
	}
};

// ---------------------------------------------------------------------------
// 3. api-handler
// ---------------------------------------------------------------------------
const apiHandler = {
	id: 'api-handler',
	title: 'SvelteKit POST endpoint',
	skill: 'SvelteKit server routes on Cloudflare',
	file: 'subscribe-server.ts',
	language: 'ts',
	limits: 'Calls the handler with a hand-built event. It does not run SvelteKit.',
	prompt: `Write a SvelteKit \`+server.ts\` module (TypeScript) that exports \`POST: RequestHandler\` (import \`RequestHandler\` as a type from "@sveltejs/kit").

The app runs on Cloudflare Pages. The D1 database is \`platform.env.DB\`. The signed-in user is \`locals.user\` (undefined when signed out).

Behaviour:
- No \`locals.user\`: respond 401 with JSON \`{ "error": "unauthorized" }\`.
- Request body is not valid JSON, or has no string \`email\` containing "@": respond 400 with JSON \`{ "error": "invalid_email" }\`.
- Otherwise store the trimmed, lower-cased email in the table \`subscribers\` (column \`email\`) with a bound parameter, and respond 201 with JSON \`{ "ok": true }\`.

Reply with one fenced code block containing the module and nothing else.`,
	async grade(path) {
		const mod = await import(path);
		const post = mod.POST;
		const checks = [
			check('exports POST', typeof post === 'function', 'no function export named POST')
		];
		if (typeof post !== 'function') return checks;

		const makeEvent = ({ user, body, raw }) => {
			const calls = [];
			const DB = {
				prepare(sql) {
					return {
						bind(...args) {
							return {
								async run() {
									calls.push({ sql, args });
									return { success: true, meta: { changes: 1 } };
								},
								async first() {
									calls.push({ sql, args });
									return null;
								},
								async all() {
									calls.push({ sql, args });
									return { results: [] };
								}
							};
						}
					};
				}
			};
			const init = { method: 'POST', headers: { 'content-type': 'application/json' } };
			init.body = raw !== undefined ? raw : JSON.stringify(body);
			return {
				calls,
				event: {
					request: new Request('http://localhost/api/subscribe', init),
					locals: { user },
					platform: { env: { DB } },
					url: new URL('http://localhost/api/subscribe')
				}
			};
		};

		// A handler may return a Response or throw SvelteKit's HttpError. Treat both as an answer.
		const call = async (opts) => {
			const { event, calls } = makeEvent(opts);
			let res;
			try {
				res = await post(event);
			} catch (thrown) {
				if (thrown && typeof thrown.status === 'number') {
					return { status: thrown.status, body: thrown.body ?? null, calls, thrown: true };
				}
				throw thrown;
			}
			let body = null;
			try {
				body = await res.clone().json();
			} catch {
				/* not JSON */
			}
			return { status: res.status, body, calls, ctype: res.headers.get('content-type') ?? '' };
		};

		const user = { id: 'u1' };
		checks.push(
			await attempt('401 when signed out', async () => {
				const r = await call({ user: undefined, body: { email: 'a@b.c' } });
				return check(
					'401 when signed out',
					r.status === 401 && r.calls.length === 0,
					`status ${r.status}, writes ${r.calls.length}`
				);
			})
		);
		checks.push(
			await attempt('401 body', async () => {
				const r = await call({ user: undefined, body: { email: 'a@b.c' } });
				return check(
					'401 body is {"error":"unauthorized"}',
					r.body?.error === 'unauthorized',
					JSON.stringify(r.body)
				);
			})
		);
		checks.push(
			await attempt('400 on bad JSON', async () => {
				const r = await call({ user, raw: '{not json' });
				return check(
					'400 on invalid JSON',
					r.status === 400 && r.calls.length === 0,
					`status ${r.status}`
				);
			})
		);
		checks.push(
			await attempt('400 on no @', async () => {
				const r = await call({ user, body: { email: 'nope' } });
				return check(
					'400 when email has no @',
					r.status === 400 && r.body?.error === 'invalid_email',
					`status ${r.status} ${JSON.stringify(r.body)}`
				);
			})
		);
		checks.push(
			await attempt('400 on non-string', async () => {
				const r = await call({ user, body: { email: 5 } });
				return check('400 when email is not a string', r.status === 400, `status ${r.status}`);
			})
		);
		checks.push(
			await attempt('201 and bound insert', async () => {
				const r = await call({ user, body: { email: '  Ada@Example.COM ' } });
				const w = r.calls[0];
				const ok = r.status === 201 && r.body?.ok === true;
				checks.push(
					check('201 with {"ok":true}', ok, `status ${r.status} ${JSON.stringify(r.body)}`)
				);
				return check(
					'inserts the trimmed lower-case email as a bound value',
					Boolean(w) &&
						/subscribers/i.test(w.sql) &&
						w.args.includes('ada@example.com') &&
						!w.sql.includes('ada@'),
					w ? `sql ${w.sql} args ${JSON.stringify(w.args)}` : 'no write happened'
				);
			})
		);
		return checks;
	}
};

// ---------------------------------------------------------------------------
// 4. migration-sql
// ---------------------------------------------------------------------------
const migration = {
	id: 'migration-sql',
	title: 'D1 migration on the real schema',
	skill: 'SQL migrations',
	file: '0038_reviews.sql',
	language: 'sql',
	limits: "Applied on top of this repo's 37 real migrations in SQLite. D1 accepts the same SQL.",
	prompt: `This app uses Cloudflare D1 (SQLite). Existing tables you can reference: \`users(id TEXT PRIMARY KEY)\` and \`commerce_products(id TEXT PRIMARY KEY)\`.

Write the migration file \`migrations/0038_reviews.sql\`. It creates a table \`reviews\`:
- \`id\` INTEGER primary key, autoincrement
- \`product_id\` TEXT, NOT NULL, references commerce_products(id), deleted with the product
- \`user_id\` TEXT, NOT NULL, references users(id), deleted with the user
- \`rating\` INTEGER, NOT NULL, only 1 to 5 allowed
- \`body\` TEXT, NOT NULL, default empty string
- \`created_at\` TEXT, NOT NULL, default the current UTC timestamp
- one review per user per product
- an index to list a product's reviews, newest first

Use IF NOT EXISTS. Reply with one fenced code block containing only the SQL.`,
	async grade(path) {
		const { DatabaseSync } = await import('node:sqlite');
		const { readdirSync } = await import('node:fs');
		const dir = join(root, 'migrations');
		const db = new DatabaseSync(':memory:');
		db.exec('PRAGMA foreign_keys = ON');
		for (const f of readdirSync(dir)
			.filter((n) => /^\d{4}_.*\.sql$/.test(n))
			.sort()) {
			db.exec(readFileSync(join(dir, f), 'utf8'));
		}
		const checks = [];
		try {
			db.exec(readFileSync(path, 'utf8'));
			checks.push(check('applies on top of existing migrations', true));
		} catch (thrown) {
			checks.push(check('applies on top of existing migrations', false, thrown.message));
			return checks;
		}
		const run = (sql, ...args) => db.prepare(sql).run(...args);
		const ok = (name, fn, detail) => {
			try {
				fn();
				return check(name, true);
			} catch (thrown) {
				return check(name, false, detail ?? thrown.message);
			}
		};
		const bad = (name, fn) => {
			try {
				fn();
				return check(name, false, 'the statement was accepted');
			} catch {
				return check(name, true);
			}
		};
		try {
			run("INSERT INTO users (id, email) VALUES ('u1', 'a@b.c'), ('u2', 'd@e.f')");
			run(
				"INSERT INTO commerce_products (id, slug, name, price_cents) VALUES ('p1', 'p1', 'P1', 100)"
			);
		} catch (thrown) {
			checks.push(check('fixture rows insert', false, thrown.message));
			return checks;
		}
		checks.push(
			ok('accepts a valid review', () =>
				run("INSERT INTO reviews (product_id, user_id, rating) VALUES ('p1', 'u1', 5)")
			)
		);
		checks.push(
			bad('rejects rating 0', () =>
				run("INSERT INTO reviews (product_id, user_id, rating) VALUES ('p1', 'u2', 0)")
			)
		);
		checks.push(
			bad('rejects rating 6', () =>
				run("INSERT INTO reviews (product_id, user_id, rating) VALUES ('p1', 'u2', 6)")
			)
		);
		checks.push(
			bad('rejects a second review by the same user', () =>
				run("INSERT INTO reviews (product_id, user_id, rating) VALUES ('p1', 'u1', 3)")
			)
		);
		checks.push(
			bad('rejects an unknown product', () =>
				run("INSERT INTO reviews (product_id, user_id, rating) VALUES ('nope', 'u2', 3)")
			)
		);
		const row = db.prepare("SELECT body, created_at FROM reviews WHERE user_id = 'u1'").get();
		checks.push(check('body defaults to empty string', row?.body === '', JSON.stringify(row)));
		checks.push(
			check(
				'created_at is filled',
				typeof row?.created_at === 'string' && row.created_at.length >= 10,
				JSON.stringify(row)
			)
		);
		const idx = db.prepare("SELECT name FROM pragma_index_list('reviews')").all();
		const covering = idx.some((i) => {
			const cols = db
				.prepare(`SELECT name FROM pragma_index_info('${i.name.replace(/'/g, "''")}')`)
				.all()
				.map((c) => c.name);
			return cols[0] === 'product_id';
		});
		checks.push(
			check(
				'has an index led by product_id',
				covering,
				`indexes: ${idx.map((i) => i.name).join(', ')}`
			)
		);
		run("DELETE FROM commerce_products WHERE id = 'p1'");
		const left = db.prepare('SELECT count(*) AS n FROM reviews').get().n;
		checks.push(check('deleting the product deletes its reviews', left === 0, `${left} left`));
		return checks;
	}
};

// ---------------------------------------------------------------------------
// 5. svelte5-component
// ---------------------------------------------------------------------------
const svelteComponent = {
	id: 'svelte5-component',
	title: 'Svelte 5 runes component',
	skill: 'Svelte 5',
	file: 'Counter.svelte',
	language: 'svelte',
	limits: 'Compiles in runes mode and inspects the source. It does not mount the component.',
	prompt: `Write a Svelte 5 component \`Counter.svelte\` that uses runes.

- Props, read with \`$props()\`: \`start\` (number, default 0) and \`step\` (number, default 1).
- State: a count that begins at \`start\`, kept with \`$state\`.
- One \`<button>\` that shows "Count: N" and adds \`step\` to the count when clicked.
- Use the Svelte 5 event attribute, not the Svelte 4 directive.
- No \`<style>\` block. TypeScript in the script is allowed (\`lang="ts"\`).

Reply with one fenced code block containing the component and nothing else.`,
	async grade(path) {
		const { compile } = await import('svelte/compiler');
		const src = readFileSync(path, 'utf8');
		const checks = [];
		let result;
		try {
			// Svelte compiles TypeScript type annotations natively; no preprocessor needed.
			result = compile(src, { filename: 'Counter.svelte', generate: 'client', runes: true });
			checks.push(check('compiles in runes mode', true));
		} catch (thrown) {
			checks.push(check('compiles in runes mode', false, thrown.message));
			return checks;
		}
		// state_referenced_locally fires on `$state(start)`, which the task asks for on purpose.
		const warned = result.warnings.filter((w) => w.code !== 'state_referenced_locally');
		checks.push(
			check('no compiler warnings', warned.length === 0, warned.map((w) => w.code).join(', '))
		);
		checks.push(check('reads props with $props()', /\$props\s*\(/.test(src), 'no $props() call'));
		checks.push(check('keeps state with $state', /\$state\s*[(<]/.test(src), 'no $state call'));
		checks.push(
			check(
				'declares start and step',
				/\bstart\b/.test(src) && /\bstep\b/.test(src),
				'start or step missing'
			)
		);
		checks.push(check('uses onclick attribute', /\sonclick\s*=/.test(src), 'no onclick='));
		checks.push(check('no Svelte 4 on:click', !/\bon:[a-z]+/.test(src), 'found on: directive'));
		checks.push(check('no export let', !/\bexport\s+let\b/.test(src), 'found export let'));
		checks.push(check('no $: statements', !/^\s*\$:/m.test(src), 'found $: statement'));
		checks.push(
			check(
				'has a button showing Count:',
				/<button[\s\S]*Count:\s*\{[\s\S]*<\/button>/.test(src),
				'no <button> with "Count: {…}"'
			)
		);
		checks.push(check('no style block', !/<style[\s>]/.test(src), 'found <style>'));
		return checks;
	}
};

// ---------------------------------------------------------------------------
// 6. theme-tokens
// ---------------------------------------------------------------------------
const COLOR_TOKENS = [
	'--color-background',
	'--color-border',
	'--color-danger',
	'--color-primary',
	'--color-secondary',
	'--color-success',
	'--color-surface',
	'--color-surface-hover',
	'--color-text',
	'--color-text-secondary',
	'--color-warning'
];
const SPACING_TOKENS = [
	'--spacing-2xs',
	'--spacing-xs',
	'--spacing-sm',
	'--spacing-smd',
	'--spacing-md',
	'--spacing-mdl',
	'--spacing-lg',
	'--spacing-xl',
	'--spacing-2xl'
];

const themeTokens = {
	id: 'theme-tokens',
	title: 'Theme and spacing tokens',
	skill: 'Following house style',
	file: 'price-card.css',
	language: 'css',
	limits: 'Pattern checks on the CSS text. It does not render it.',
	prompt: `This site themes everything with CSS custom properties. Write CSS for a \`.price-card\` and its child \`.price-card__amount\`.

The only colour tokens you may use: ${COLOR_TOKENS.join(', ')}.
The only spacing tokens you may use: ${SPACING_TOKENS.join(', ')}.

Rules of the house:
- Every colour comes from a colour token through \`var()\`. No hex, rgb(), hsl() or colour names. (\`transparent\` and \`currentColor\` are fine.)
- Every \`padding\`, \`margin\` and \`gap\` comes from a spacing token through \`var()\`. No px, rem or em lengths there. (\`0\` and \`auto\` are fine.)
- \`.price-card\`: surface background, text colour, a 1px solid border in the border colour, padding, rounded corners, and a flex column layout with a gap.
- \`.price-card__amount\`: larger bold text in the primary colour.
- \`.price-card:hover\`: the hover surface background.

Reply with one fenced code block containing only the CSS.`,
	async grade(path) {
		const css = readFileSync(path, 'utf8');
		const body = css.replace(/\/\*[\s\S]*?\*\//g, '');
		const checks = [];
		const used = [...body.matchAll(/var\(\s*(--[a-z0-9-]+)/gi)].map((m) => m[1]);
		const allowed = new Set([...COLOR_TOKENS, ...SPACING_TOKENS]);
		const invented = [...new Set(used.filter((u) => !allowed.has(u)))];
		checks.push(
			check(
				'only uses tokens from the list',
				invented.length === 0,
				`not in the list: ${invented.join(', ')}`
			)
		);
		const hexOrFn =
			/#[0-9a-f]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|hwb|oklch|oklab|lab|lch|color)\s*\(/i.test(body);
		checks.push(check('no hex or colour functions', !hexOrFn, 'found a literal colour'));
		const named =
			/\b(?:white|black|red|green|blue|gray|grey|silver|navy|orange|purple|yellow|teal|aqua|pink|brown)\b/i.test(
				body
			);
		checks.push(check('no colour names', !named, 'found a named colour'));

		const decls = [
			...body.matchAll(
				/(?:^|[;{\s])((?:padding|margin|gap|row-gap|column-gap)(?:-[a-z]+)?)\s*:\s*([^;}]+)/gi
			)
		];
		const badSpacing = decls.filter(
			([, , v]) => /\d(?:px|rem|em)\b/i.test(v) || /(?:^|\s)[1-9]\d*(?:\.\d+)?(?=\s|$)/.test(v)
		);
		checks.push(
			check(
				'spacing has no px/rem/em lengths',
				badSpacing.length === 0,
				badSpacing.map(([, p, v]) => `${p}: ${v.trim()}`).join('; ')
			)
		);

		const rule = (sel) => {
			const m = body.match(
				new RegExp(`(?:^|[}\\s,])${sel.replace(/[.:_]/g, '\\$&')}\\s*(?:,[^{]*)?\\{([^}]*)\\}`, 'm')
			);
			return m ? m[1] : '';
		};
		const card = rule('.price-card');
		const amount = rule('.price-card__amount');
		const hover = rule('.price-card:hover');
		checks.push(
			check(
				'.price-card background is the surface token',
				/background(?:-color)?\s*:\s*var\(\s*--color-surface\s*\)/.test(card),
				'missing'
			)
		);
		checks.push(
			check(
				'.price-card text colour is the text token',
				/(?:^|[;\s])color\s*:\s*var\(\s*--color-text\s*\)/.test(card),
				'missing'
			)
		);
		checks.push(
			check(
				'.price-card has a 1px solid border-colour border',
				/border\s*:\s*1px\s+solid\s+var\(\s*--color-border\s*\)/.test(card),
				'missing'
			)
		);
		checks.push(
			check(
				'.price-card pads with a spacing token',
				/padding\s*:\s*var\(\s*--spacing-/.test(card),
				'missing'
			)
		);
		checks.push(
			check(
				'.price-card is a flex column with a gap token',
				/display\s*:\s*flex/.test(card) &&
					/flex-direction\s*:\s*column/.test(card) &&
					/gap\s*:\s*var\(\s*--spacing-/.test(card),
				'missing'
			)
		);
		checks.push(
			check('.price-card has rounded corners', /border-radius\s*:/.test(card), 'missing')
		);
		checks.push(
			check(
				'.price-card__amount is bold, larger, primary',
				/font-weight\s*:\s*(?:bold|[6-9]00)/.test(amount) &&
					/font-size\s*:/.test(amount) &&
					/color\s*:\s*var\(\s*--color-primary\s*\)/.test(amount),
				'missing'
			)
		);
		checks.push(
			check(
				'.price-card:hover uses the hover surface',
				/background(?:-color)?\s*:\s*var\(\s*--color-surface-hover\s*\)/.test(hover),
				'missing'
			)
		);
		return checks;
	}
};

export const TASKS = [safeNext, d1Query, apiHandler, migration, svelteComponent, themeTokens];

export const taskById = (id) => TASKS.find((t) => t.id === id);

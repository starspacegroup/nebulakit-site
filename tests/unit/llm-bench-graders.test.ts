import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { TASKS } from '../../scripts/llm-bench/tasks.mjs';
import { extractCode, grade, median, summarize } from '../../scripts/llm-bench/lib.mjs';

/**
 * The benchmark is only worth publishing if its graders are fair. Each grader must
 * pass a known-good answer and fail a known-bad one, in the same sandbox the real
 * run uses. Scratch files go to .llm-outputs/ (AGENTS.md section 4).
 */

type Task = { id: string; file: string; language: string; prompt: string };
type Check = { name: string; ok: boolean; detail: string };

const ref = (file: string) => resolve('scripts/llm-bench/reference', file);
const scratch = mkdtempSync(join(resolve('.llm-outputs'), 'bench-test-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const task = (id: string) => (TASKS as Task[]).find((t) => t.id === id)!;
const failing = (checks: Check[]) => checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`);

describe('reference solutions', () => {
	for (const t of TASKS as Task[]) {
		it(`${t.id}: the reference passes every check`, async () => {
			const { checks } = await grade(t, ref(t.file));
			expect(failing(checks)).toEqual([]);
			expect(checks.length).toBeGreaterThan(3);
		}, 30000);
	}
});

describe('bad answers fail', () => {
	const bad = async (id: string, code: string) => {
		const t = task(id);
		const path = join(scratch, `${id}-${t.file}`);
		writeFileSync(path, code);
		return failing((await grade(t, path)).checks);
	};

	it('safe-next: a startsWith("/") check alone lets // through', async () => {
		const f = await bad('safe-next', 'export const safeNext = (n: any, d = "/") => (typeof n === "string" && n.startsWith("/") ? n : d);');
		expect(f.join('\n')).toMatch(/\/\/evil/);
	}, 30000);

	it('d1-query: an interpolated value is caught', async () => {
		const f = await bad(
			'd1-query',
			'export async function lowStock(db: any, t: number, l = 10) { return (await db.prepare(`SELECT id, name, stock FROM products WHERE archived = 0 AND stock <= ${t} ORDER BY stock, name LIMIT ${l}`).all()).results; }'
		);
		expect(f.join('\n')).toMatch(/bound, not interpolated/);
	}, 30000);

	it('api-handler: forgetting the auth check is caught', async () => {
		const f = await bad(
			'api-handler',
			'export const POST = async () => new Response(JSON.stringify({ ok: true }), { status: 201 });'
		);
		expect(f.join('\n')).toMatch(/401/);
	}, 30000);

	it('migration-sql: SQL that does not apply is caught', async () => {
		const f = await bad('migration-sql', 'CREATE TABLE reviews (id INTEGER, product_id INTEGER REFERENCES nothing(id)');
		expect(f.join('\n')).toMatch(/applies on top/);
	}, 30000);

	it('migration-sql: a table with no rating check is caught', async () => {
		const f = await bad(
			'migration-sql',
			'CREATE TABLE reviews (id INTEGER PRIMARY KEY AUTOINCREMENT, product_id TEXT NOT NULL REFERENCES commerce_products(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, rating INTEGER NOT NULL, body TEXT NOT NULL DEFAULT \'\', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(product_id,user_id));'
		);
		expect(f.join('\n')).toMatch(/rating [06]/);
	}, 30000);

	it('svelte5-component: Svelte 4 syntax is caught', async () => {
		const f = await bad(
			'svelte5-component',
			'<script>\n export let start = 0;\n export let step = 1;\n let count = start;\n</script>\n<button on:click={() => (count += step)}>Count: {count}</button>'
		);
		expect(f.join('\n')).toMatch(/export let|on:click|runes/);
	}, 30000);

	it('theme-tokens: a hex colour and an invented token are caught', async () => {
		const f = await bad('theme-tokens', '.price-card { background: #fff; padding: 16px; color: var(--color-fancy); }');
		const all = f.join('\n');
		expect(all).toMatch(/hex/);
		expect(all).toMatch(/spacing/);
		expect(all).toMatch(/tokens from the list/);
	}, 30000);

	it('a solution that hangs is killed and reported', async () => {
		const t = task('safe-next');
		const path = join(scratch, 'hang.ts');
		writeFileSync(path, 'while (true) {}\nexport const safeNext = () => "/";');
		const { checks } = await grade(t, path, { timeoutMs: 1500 });
		expect(failing(checks).join()).toMatch(/timed out/);
	}, 30000);

	it('a solution cannot reach the network or write files', async () => {
		const t = task('safe-next');
		const path = join(scratch, 'escape.ts');
		const target = join(scratch, 'written.txt');
		writeFileSync(
			path,
			`import { writeFileSync } from 'node:fs';\nexport const safeNext = () => { try { writeFileSync(${JSON.stringify(target)}, 'x'); } catch {} return '/'; };\nsafeNext();`
		);
		await grade(t, path);
		const { existsSync } = await import('node:fs');
		expect(existsSync(target)).toBe(false);
	}, 30000);
});

describe('helpers', () => {
	it('extractCode takes the first fenced block, or the whole reply', () => {
		expect(extractCode('Here:\n```ts\nconst a = 1;\n```\nDone')).toBe('const a = 1;\n');
		expect(extractCode('```\nx\n```\n```\ny\n```')).toBe('x\n');
		expect(extractCode('plain text')).toBe('plain text\n');
		expect(extractCode(undefined)).toBe('\n');
	});

	it('median ignores missing values', () => {
		expect(median([3, 1, null, 2])).toBe(2);
		expect(median([1, 2, 3, 4])).toBe(2.5);
		expect(median([])).toBeNull();
	});

	it('summarize counts tasks and checks', () => {
		const s = summarize([
			{ passed: true, checks: [{ ok: true }, { ok: true }], tokensPerSecond: 10, wallMs: 100, outputTokens: 5 },
			{ passed: false, checks: [{ ok: true }, { ok: false }], tokensPerSecond: 30, wallMs: 300, outputTokens: 7 }
		]);
		expect(s).toMatchObject({ tasksPassed: 1, tasks: 2, checksPassed: 3, checks: 4, medianTokensPerSecond: 20, medianWallMs: 200, outputTokens: 12 });
	});

	it('every task prompt asks for a single code block', () => {
		for (const t of TASKS as Task[]) expect(t.prompt).toMatch(/one fenced code block/);
	});
});

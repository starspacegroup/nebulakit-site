#!/usr/bin/env node
/**
 * Run D1 migrations against THIS project's database.
 *
 * Why this exists: these scripts used to be hardcoded to `nebulakit-site-db`, the
 * template's own database name. Every derived project inherited that, so
 * `db:migrate` either failed ("no database named nebulakit-site-db") or — for anyone
 * who still had the template's leaked id in place — applied the project's
 * migrations into the SHARED database. That is how one D1 ended up with 28
 * tables and four projects' migrations interleaved. See docs/CLOUDFLARE_SETUP.md.
 *
 * The database name now comes from wrangler.toml, which is the same file the
 * binding id comes from, so the two can no longer disagree.
 *
 * Usage (via package.json):
 *   bun run db:migrate          -> apply --remote
 *   bun run db:migrate:local    -> apply --local
 *   bun run db:migrate:list     -> list --remote
 *   bun run db:migrate:staging  -> apply --remote to the staging database (wrangler.staging.toml, docs/STAGING.md)
 * Extra args are passed through to wrangler.
 *
 * `--remote` is passed EXPLICITLY. wrangler defaults `d1 migrations` to the local
 * miniflare SQLite file, so omitting it made `bun run db:migrate` claim to migrate
 * production while quietly writing to .wrangler/state — the schema never reached
 * Cloudflare and nothing reported a problem.
 */
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const [action = 'apply', ...allArgs] = process.argv.slice(2);
// --staging: the staging project's own database, from wrangler.staging.toml. Refused unless that file
// gives staging its own ids (never production's).
const STAGING = allArgs.includes('--staging');
const rest = allArgs.filter((a) => a !== '--staging');
const CONFIG = join(root, STAGING ? 'wrangler.staging.toml' : 'wrangler.toml');
if (!['apply', 'list'].includes(action)) {
	console.error(`db-migrate: unknown action "${action}" (expected apply or list)`);
	process.exit(1);
}

// `--local` applies migrations to the miniflare SQLite file under .wrangler/ and
// never contacts Cloudflare, so placeholder ids are harmless there — and must
// stay harmless, or a fresh clone of this template can't run its own e2e suite
// until someone provisions an account. Remote runs keep the hard guard: that
// path is the one that writes to whatever the ids point at.
const LOCAL = rest.includes('--local');

// Run the guard here rather than relying on npm's pre* hooks — bun does not run
// them, so the hooks alone would leave `bun run db:migrate` unprotected.
const check = spawnSync(
	'node',
	[
		join(root, 'scripts', 'check-bindings.mjs'),
		...(STAGING ? [CONFIG] : []),
		...(LOCAL ? ['--warn'] : [])
	],
	{ cwd: root, stdio: 'inherit' }
);
if (check.status !== 0) process.exit(check.status ?? 1);

let toml;
try {
	toml = readFileSync(CONFIG, 'utf8');
} catch {
	console.error(`db-migrate: cannot read ${CONFIG}`);
	process.exit(1);
}

// First [[d1_databases]] entry — the DB binding the app actually uses.
const match = toml.match(/^\s*database_name\s*=\s*"([^"]+)"/m);
const name = match?.[1];

if (!name || (/REPLACE_ME/.test(name) && !LOCAL)) {
	console.error(`
  ✗ ${STAGING ? 'wrangler.staging.toml' : 'wrangler.toml'} has no real database_name yet${name ? ` (found "${name}")` : ''}.

  Create this project's own resources first:
    bun run setup:cf

  See docs/CLOUDFLARE_SETUP.md.
`);
	process.exit(1);
}

// Be explicit about which database is being touched. Without this, wrangler's
// default (local) silently wins and a "production" migration goes nowhere.
if (STAGING) {
	// Never migrate "staging" if its config shares production's database.
	const { parseWrangler, checkStaging } = await import('./lib/staging.mjs');
	const prodText = readFileSync(join(root, 'wrangler.toml'), 'utf8');
	const { errors } = checkStaging(parseWrangler(prodText), parseWrangler(toml));
	if (errors.length) {
		console.error('\n  ✗ Staging is not safe to migrate:\n');
		for (const e of errors) console.error(`    - ${e}`);
		process.exit(1);
	}
}

const target = LOCAL ? [] : ['--remote'];
const args = [
	'wrangler',
	'd1',
	'migrations',
	action,
	name,
	...target,
	...(STAGING ? ['--config', 'wrangler.staging.toml'] : []),
	...rest
];
console.log(`db-migrate: ${args.join(' ')}\n`);
const run = spawnSync('npx', args, {
	cwd: root,
	stdio: 'inherit',
	shell: process.platform === 'win32'
});
process.exit(run.status ?? 1);

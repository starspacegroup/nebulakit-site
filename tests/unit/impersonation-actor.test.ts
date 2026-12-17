/**
 * loadActor / resolveImpersonation edges: legacy stats flag, missing
 * permission table, the impersonator's display login fallbacks, and the
 * stats clamp. Complements impersonation.test.ts.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { D1Database } from '@cloudflare/workers-types';
import { createSqliteD1 } from '../helpers/sqlite-d1';
import { loadActor, resolveImpersonation } from '../../src/lib/server/impersonation';

let db: D1Database;
const platform = { env: { GITHUB_OWNER_ID: 'nobody' } } as never;

async function add(id: string, o: Record<string, unknown> = {}) {
	await db
		.prepare(
			'INSERT INTO users (id, email, name, github_login, is_admin, role, can_view_stats) VALUES (?, ?, ?, ?, ?, ?, ?)'
		)
		.bind(
			id,
			(o.email as string) ?? `${id}@x.co`,
			(o.name as string | null) ?? null,
			(o.login as string | null) ?? null,
			o.role === 'user' ? 0 : 1,
			(o.role as string) ?? 'admin',
			(o.stats as number) ?? 0
		)
		.run();
}

const target = (over: Record<string, unknown> = {}) =>
	({
		id: 't',
		email: 't@x.co',
		name: 'T',
		role: 'user',
		isOwner: false,
		permissions: [],
		canViewStats: false,
		...over
	}) as never;

beforeEach(() => {
	db = createSqliteD1();
});

describe('loadActor', () => {
	it('is null for an unknown id and when the users table cannot be read', async () => {
		expect(await loadActor(db, platform, 'ghost')).toBeNull();
		const broken = {
			prepare: () => {
				throw new Error('no db');
			}
		} as unknown as D1Database;
		expect(await loadActor(broken, platform, 'x')).toBeNull();
	});

	it('grants a legacy stats flag to an admin once, without duplicating a held permission', async () => {
		await add('legacy', { stats: 1 });
		const a = await loadActor(db, platform, 'legacy');
		expect(a?.permissions).toEqual(['stats']);
		await db
			.prepare("INSERT INTO user_permissions (user_id, permission) VALUES ('legacy','stats')")
			.run();
		expect((await loadActor(db, platform, 'legacy'))?.permissions).toEqual(['stats']);
	});

	it('a plain user holds no permissions even with the legacy flag', async () => {
		await add('u', { role: 'user', stats: 1 });
		expect((await loadActor(db, platform, 'u'))?.permissions).toEqual([]);
	});

	it('falls back to no permissions when the permission table fails', async () => {
		await add('adm');
		await db.prepare('DROP TABLE user_permissions').run();
		const a = await loadActor(db, platform, 'adm');
		expect(a?.role).toBe('admin');
		expect(a?.permissions).toEqual([]);
	});
});

describe('resolveImpersonation display login', () => {
	const grant = async (id: string, o: Record<string, unknown> = {}) => {
		await add(id, o);
		await db
			.prepare("INSERT INTO user_permissions (user_id, permission) VALUES (?, 'users-manage')")
			.bind(id)
			.run();
	};

	it('prefers the github login, then the email local part, and carries the name', async () => {
		await grant('g', { login: 'octo', name: 'Octo' });
		let r = await resolveImpersonation(db, platform, 'g', target());
		expect(r?.impersonator).toEqual({ id: 'g', login: 'octo', name: 'Octo' });

		await grant('e', { email: 'jane@x.co' });
		r = await resolveImpersonation(db, platform, 'e', target());
		expect(r?.impersonator).toEqual({ id: 'e', login: 'jane', name: undefined });

		await grant('z', { email: '@weird.co' });
		r = await resolveImpersonation(db, platform, 'z', target());
		expect(r?.impersonator?.login).toBe('@weird.co');
	});

	it('refuses an unknown actor', async () => {
		expect(await resolveImpersonation(db, platform, 'ghost', target())).toBeNull();
	});

	it('property: the session never gains stats unless target and actor both hold it', async () => {
		await grant('hasStats');
		await db
			.prepare("INSERT INTO user_permissions (user_id, permission) VALUES ('hasStats','stats')")
			.run();
		await grant('noStats');
		await fc.assert(
			fc.asyncProperty(fc.boolean(), fc.boolean(), fc.boolean(), async (flag, held, actorHas) => {
				const r = await resolveImpersonation(
					db,
					platform,
					actorHas ? 'hasStats' : 'noStats',
					target({ canViewStats: flag, permissions: held ? ['stats'] : [] })
				);
				expect(r?.canViewStats).toBe(flag && held && actorHas);
				expect(r?.permissions?.includes('stats')).toBe(held && actorHas);
			}),
			{ numRuns: 24 }
		);
	});
});

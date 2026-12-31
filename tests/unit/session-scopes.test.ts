/**
 * What a signed-in session may do on `/api/v1/*`. The rule: the API allows an
 * admin exactly what the admin screens do (dafny/SessionScopesCore.dfy).
 */
import '../helpers/server-response';
import fc from 'fast-check';
import { beforeEach, describe, expect, it } from 'vitest';
import type { D1Database } from '@cloudflare/workers-types';
import { API_SCOPES, hasScope } from '@nebulakit/security';
import { createSqliteD1 } from '../helpers/sqlite-d1';
import { sessionScopes } from '../../src/lib/server/session-scopes';
import { PERMISSIONS } from '../../src/lib/access/permissions';
import * as orders from '../../src/routes/api/v1/orders/+server';
import * as products from '../../src/routes/api/v1/products/+server';
import * as pricing from '../../src/routes/api/v1/pricing/+server';

const base = { id: 'a', login: 'admin', email: 'a@x', isOwner: false };
const grants = fc.subarray([...PERMISSIONS]);

describe('session scopes', () => {
	it('gives the owner and a superadmin everything, whatever was granted', () => {
		fc.assert(
			fc.property(grants, fc.constantFrom(...API_SCOPES), (permissions, scope) => {
				for (const rank of [{ isOwner: true }, { isSuperAdmin: true }]) {
					const held = sessionScopes({ ...base, ...rank, permissions })!;
					expect(hasScope(held, scope)).toBe(true);
				}
			})
		);
	});

	it('gives an admin a scope only with the area that screen needs', () => {
		const area: Partial<Record<(typeof API_SCOPES)[number], string>> = {
			'products:read': 'shop',
			'products:write': 'shop',
			'orders:read': 'shop',
			'orders:write': 'shop',
			'pages:read': 'pages',
			'pages:write': 'pages'
		};
		fc.assert(
			fc.property(grants, fc.constantFrom(...API_SCOPES), (permissions, scope) => {
				const held = sessionScopes({ ...base, isAdmin: true, permissions })!;
				const needed = area[scope];
				const expected =
					scope === 'site:read' || (needed !== undefined && permissions.includes(needed as never));
				expect(hasScope(held, scope)).toBe(expected);
			})
		);
	});

	it('gives nothing to anyone who is not an admin, whatever stale rows say', () => {
		fc.assert(
			fc.property(grants, (permissions) => {
				expect(sessionScopes({ ...base, permissions })).toBeNull();
			})
		);
		expect(sessionScopes(null)).toBeNull();
		expect(sessionScopes(undefined)).toBeNull();
	});
});

describe('site API with an admin session', () => {
	let db: D1Database;
	beforeEach(() => {
		db = createSqliteD1();
	});

	async function status(handler: unknown, permissions: string[], method = 'GET') {
		const url = new URL('/api/v1/x', 'https://shop.test');
		const request = new Request(url, {
			method,
			headers: method === 'GET' ? {} : { 'content-type': 'application/json' },
			body: method === 'GET' ? undefined : '{}'
		});
		const response = await (handler as (event: never) => Promise<Response>)({
			request,
			url,
			params: {},
			locals: { user: { ...base, isAdmin: true, permissions } },
			platform: { env: { DB: db } }
		} as never);
		return response.status;
	}

	it('refuses orders and products to an admin without the shop', async () => {
		expect(await status(orders.GET, ['pages'])).toBe(403);
		expect(await status(products.POST, ['pages'], 'POST')).toBe(403);
		expect(await status(orders.GET, ['shop'])).toBe(200);
	});

	it('keeps regional pricing with the owner, as its admin screen does', async () => {
		expect(await status(pricing.GET, ['shop'])).toBe(403);
		expect(await status(pricing.PUT, [...PERMISSIONS], 'PUT')).toBe(403);
	});
});

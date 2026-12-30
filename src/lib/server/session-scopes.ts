/**
 * What a signed-in session may do on `/api/v1/*`: the same as the admin screens
 * let that person do. Without this, the API is a way around the areas an admin
 * was not given (docs: src/lib/access/permissions.ts).
 *
 * The decision is proved in dafny/SessionScopesCore.dfy and compiled to
 * ./generated/session-scopes-core.js. This file is the typed boundary.
 */
import BigNumber from 'bignumber.js';
import { API_SCOPES, type ApiScope } from '@nebulakit/security';
import { can } from '$lib/access/permissions';
import { SessionScopesCore } from './generated/session-scopes-core.js';

const core = SessionScopesCore.__default;

const AREA = { anyAdmin: 0, pages: 1, shop: 2, ownerOnly: 3 } as const;

/** A new scope does not compile until it says which area it belongs to. */
const SCOPE_AREA: Record<ApiScope, keyof typeof AREA> = {
	'site:read': 'anyAdmin',
	'site:admin': 'ownerOnly',
	'products:read': 'shop',
	'products:write': 'shop',
	'orders:read': 'shop',
	'orders:write': 'shop',
	'pages:read': 'pages',
	'pages:write': 'pages',
	// Regional pricing is a setting: /admin/settings/pricing is owner-only.
	'pricing:read': 'ownerOnly',
	'pricing:write': 'ownerOnly'
};

/** The scopes a session holds, or null when it is not an API caller at all. */
export function sessionScopes(user: App.Locals['user'] | null): ApiScope[] | null {
	if (!user) return null;
	const rank = user.isOwner || user.isSuperAdmin ? 2 : user.isAdmin ? 1 : 0;
	if (rank === 0) return null;
	// `site:admin` implies every other scope.
	if (rank === 2) return ['site:admin'];
	const pages = can(user, 'pages');
	const shop = can(user, 'shop');
	return API_SCOPES.filter((scope) =>
		core.Allowed(new BigNumber(rank), new BigNumber(AREA[SCOPE_AREA[scope]]), pages, shop)
	);
}

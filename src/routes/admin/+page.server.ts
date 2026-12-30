import type { PageServerLoad } from './$types';
import { loadAccessConfig } from '$lib/server/access-gate';
import { requireAdmin } from '$lib/server/auth-guards';

export const load: PageServerLoad = async ({ locals, platform }) => {
	// The layout's redirect is not enough: `__data.json` can ask for this load alone, and it
	// returns the sign-in allowlist and the owner's account.
	requireAdmin(locals);

	// Fetch OAuth configuration from KV
	let authConfig = null;
	let adminId = null;
	let adminUsername = null;
	let resetRouteDisabled = false;

	if (platform?.env?.KV) {
		try {
			// Get OAuth config
			const authConfigStr = await platform.env.KV.get('auth_config:github');
			if (authConfigStr) {
				authConfig = JSON.parse(authConfigStr);
			}

			// Get admin user info
			adminId = await platform.env.KV.get('github_owner_id');
			adminUsername = await platform.env.KV.get('github_owner_username');

			// Get reset route status
			resetRouteDisabled = (await platform.env.KV.get('reset_route_disabled')) === 'true';
		} catch (err) {
			console.error('Failed to fetch setup info from KV:', err);
		}
	}

	const access = await loadAccessConfig(platform);
	const accessPinned =
		platform?.env?.ALLOW_SIGNUPS !== undefined || platform?.env?.LOGIN_ALLOWLIST !== undefined;

	return {
		access: { ...access, pinnedByEnvironment: accessPinned },
		setupInfo: {
			hasOAuthConfig: !!authConfig,
			oauthProvider: authConfig?.provider || null,
			oauthClientId: authConfig?.clientId || null,
			adminId: adminId || null,
			adminUsername: adminUsername || null,
			resetRouteDisabled
		}
	};
};

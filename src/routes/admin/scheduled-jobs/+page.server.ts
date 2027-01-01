import { error } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/auth-guards';
import { getJobOverview } from '$lib/server/scheduler/overview';
import type { PageServerLoad } from './$types';

/**
 * Registered jobs with their last run and next expected run, for any admin. Guarded here
 * because the layout's redirect does not run when `__data.json` asks for this load alone.
 */
export const load: PageServerLoad = async ({ locals, platform }) => {
	requireAdmin(locals);
	const db = platform?.env?.DB;
	if (!db) throw error(503, 'Database not available');
	return getJobOverview(db);
};

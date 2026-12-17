/**
 * CMS Single Content Item API
 *
 * GET    /api/cms/[type]/[id] - Get a single item
 * PUT    /api/cms/[type]/[id] - Update an item
 * DELETE /api/cms/[type]/[id] - Delete an item
 */
import { invalidateLayoutChrome } from '$lib/server/layout-chrome';
import { describeContentLoss, detectContentLoss } from '$lib/cms/content-loss';
import { LockedContentError } from '$lib/cms/types';
import { getContentTypeRoutePrefix } from '$lib/cms/utils';
import { runTimestampProofJob } from '$lib/content-proof/proof-job';
import {
	deleteContentItem,
	getContentItem,
	getContentTypeBySlug,
	updateContentItem
} from '$lib/services/cms';
import { requirePermission } from '$lib/server/auth-guards';
import {
	contentSnapshot,
	deleteContentItemWithHistory,
	recordContentUpdate
} from '$lib/server/content-history';
import { revisionsEnabled } from '$lib/server/revisions';
import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ platform, locals, params }) => {
	requirePermission(locals, 'cms');

	const db = platform?.env?.DB;
	if (!db) {
		throw error(500, 'Database not available');
	}

	try {
		const item = await getContentItem(db, params.id);
		if (!item) {
			throw error(404, 'Content item not found');
		}

		return json({ item });
	} catch (err: any) {
		if (err?.status) throw err;
		console.error('Failed to get content item:', err);
		throw error(500, 'Failed to get content item');
	}
};

export const PUT: RequestHandler = async ({ platform, locals, params, request, url }) => {
	const user = requirePermission(locals, 'cms');

	const db = platform?.env?.DB;
	if (!db) {
		throw error(500, 'Database not available');
	}

	try {
		const contentType = await getContentTypeBySlug(db, params.type);
		if (!contentType) {
			throw error(404, `Content type "${params.type}" not found`);
		}

		// Read before writing: the proof job fires only on the FIRST publish,
		// which we can only detect by comparing against the prior state.
		const existing = await getContentItem(db, params.id);
		if (!existing) {
			throw error(404, 'Content item not found');
		}

		const history = await revisionsEnabled(db);
		const before = history ? await contentSnapshot(db, existing) : null;
		const body = await request.json();

		// The editor can flatten an svg, figure or table into prose and still report
		// success. Refuse a save that loses one unless the caller confirms it.
		if (body.fields && body.allowContentLoss !== true) {
			const losses = detectContentLoss(existing.fields, body.fields, contentType.fields);
			if (losses.length > 0) throw error(409, describeContentLoss(losses));
		}

		const item = await updateContentItem(
			db,
			params.id,
			{
				title: body.title,
				slug: body.slug,
				status: body.status,
				fields: body.fields,
				seoTitle: body.seoTitle,
				seoDescription: body.seoDescription,
				seoImage: body.seoImage,
				showInCommandPalette: body.showInCommandPalette,
				tagIds: body.tagIds
			},
			// Provenance actor comes from the session, never the request body.
			user.id
		);

		if (!item) {
			throw error(404, 'Content item not found');
		}
		if (before) await recordContentUpdate(db, before, existing, item, user.id);

		if (!existing.publishedAt && item.publishedAt && contentType.settings.enableTimestampProof) {
			const publicUrl = `${url.origin}${getContentTypeRoutePrefix(contentType)}/${item.slug}`;
			platform?.context?.waitUntil(runTimestampProofJob(db, item, publicUrl));
		}

		await invalidateLayoutChrome();
		return json({ item });
	} catch (err: any) {
		if (err instanceof LockedContentError) throw error(400, err.message);
		if (err?.status) throw err;
		console.error('Failed to update content item:', err);
		throw error(500, 'Failed to update content item');
	}
};

export const DELETE: RequestHandler = async ({ platform, locals, params }) => {
	const user = requirePermission(locals, 'cms');

	const db = platform?.env?.DB;
	if (!db) {
		throw error(500, 'Database not available');
	}

	try {
		// With history on, keep a snapshot first; with it off this is the plain delete.
		let deleted: boolean;
		if (await revisionsEnabled(db)) {
			const existing = await getContentItem(db, params.id);
			if (!existing) {
				throw error(404, 'Content item not found');
			}
			deleted = (
				await deleteContentItemWithHistory(
					db,
					existing,
					() => deleteContentItem(db, params.id),
					user.id
				)
			).deleted;
		} else {
			deleted = await deleteContentItem(db, params.id);
		}
		if (!deleted) {
			throw error(404, 'Content item not found');
		}

		await invalidateLayoutChrome();
		return json({ success: true });
	} catch (err: any) {
		if (err instanceof LockedContentError) throw error(400, err.message);
		if (err?.status) throw err;
		console.error('Failed to delete content item:', err);
		throw error(500, 'Failed to delete content item');
	}
};

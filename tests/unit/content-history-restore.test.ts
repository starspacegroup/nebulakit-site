/**
 * restoreContentRevision: the paths revisions.test.ts leaves out — a locked
 * (published) item, tags/author carried across a recreate, and snapshots with
 * missing optional fields.
 */
import { describe, expect, it } from 'vitest';
import { createSqliteD1 } from '../helpers/sqlite-d1';
import { recordRevision, setRevisionsEnabled } from '../../src/lib/server/revisions';
import { contentSnapshot, restoreContentRevision } from '../../src/lib/server/content-history';
import {
	createContentItem,
	createContentTag,
	createContentTypeInDB,
	getContentItem,
	getItemTags
} from '../../src/lib/services/cms';

async function setup(lock = false) {
	const db = createSqliteD1();
	await setRevisionsEnabled(db, true);
	const type = (await createContentTypeInDB(db, {
		name: 'Post',
		slug: 'post',
		fields: [{ name: 'body', label: 'Body', type: 'richtext' } as never],
		settings: lock ? { lockTitleAndSlugAfterPublish: true } : {}
	}))!;
	return { db, type };
}

describe('restoreContentRevision', () => {
	it('reports a lock instead of throwing when the item was published and its title is locked', async () => {
		const { db } = await setup(true);
		const item = (await createContentItem(db, {
			contentTypeSlug: 'post',
			title: 'Original',
			slug: 'orig',
			status: 'published',
			fields: { body: '<p>x</p>' }
		}))!;
		const snap = await contentSnapshot(db, item);
		const id = await recordRevision(db, {
			entityType: 'content_item',
			entityId: item.id,
			label: 'x',
			action: 'update',
			snapshot: { ...snap, title: 'Renamed' }
		});
		const res = await restoreContentRevision(db, id!, null);
		expect(res).toMatchObject({ ok: false });
		expect((res as { error: string }).error).toMatch(/title/i);
		expect((await getContentItem(db, item.id))!.title).toBe('Original');
	});

	it('restores over a live item using its own status when the snapshot has none', async () => {
		const { db } = await setup();
		const item = (await createContentItem(db, {
			contentTypeSlug: 'post',
			title: 'A',
			slug: 'a',
			status: 'draft',
			fields: { body: '<p>1</p>' }
		}))!;
		const id = await recordRevision(db, {
			entityType: 'content_item',
			entityId: item.id,
			label: 'a',
			action: 'update',
			snapshot: { contentTypeId: item.contentTypeId, title: 'Back', slug: 'a' }
		});
		const res = await restoreContentRevision(db, id!, 'actor');
		expect(res).toMatchObject({ ok: true, title: 'Back' });
		const live = (await getContentItem(db, item.id))!;
		expect(live.status).toBe('draft');
		expect(live.seoTitle ?? '').toBe('');
	});

	it('recreates a deleted item with its valid author and tags, dropping unknown tags', async () => {
		const { db, type } = await setup();
		await db
			.prepare(
				"INSERT INTO users (id, email, name, is_admin, role) VALUES ('au','au@x.co','Au',1,'admin')"
			)
			.run();
		const tag = (await createContentTag(db, type.id, 'News'))!;
		const id = await recordRevision(db, {
			entityType: 'content_item',
			entityId: 'recreated',
			label: 'r',
			action: 'delete',
			snapshot: {
				contentTypeId: type.id,
				title: 'R',
				slug: 'r',
				status: 'published',
				fields: { body: '<p>ok</p><script>x</script>' },
				authorId: 'au',
				tagIds: [tag.id, 'missing'],
				seoTitle: 'S',
				publishedAt: '2024-01-02T03:04:05Z',
				createdAt: '2024-01-01T00:00:00Z'
			}
		});
		const res = await restoreContentRevision(db, id!, null, 'post');
		expect(res).toMatchObject({ ok: true, itemId: 'recreated', typeSlug: 'post' });
		const back = (await getContentItem(db, 'recreated'))!;
		expect(back.authorId).toBe('au');
		expect(back.publishedAt).toBe('2024-01-02T03:04:05Z');
		expect(JSON.stringify(back.fields)).not.toContain('<script');
		expect((await getItemTags(db, 'recreated')).map((t) => t.id)).toEqual([tag.id]);
		// restoring a delete marks it done, so it cannot be undone twice
		const row = await db
			.prepare('SELECT restored_at FROM revisions WHERE id = ?')
			.bind(id)
			.first<{ restored_at: string | null }>();
		expect(row?.restored_at).toBeTruthy();
	});
});

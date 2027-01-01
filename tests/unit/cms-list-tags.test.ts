import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { createSqliteD1 } from '../helpers/sqlite-d1';
import {
	createContentItem,
	createContentTag,
	createContentTypeInDB,
	getItemTags,
	listContentItems,
	updateContentItem
} from '../../src/lib/services/cms';

// The admin edit form takes its selected tags from the listed item and always sends them back on
// save, so a list without tags made every save delete them.
async function seed() {
	const db = createSqliteD1();
	const type = (await createContentTypeInDB(db, {
		name: 'Post',
		slug: 'post',
		fields: [],
		settings: { hasTags: true }
	}))!;
	const tagIds: string[] = [];
	for (const name of ['News', 'Tips', 'Notes']) {
		tagIds.push((await createContentTag(db, type.id, name))!.id);
	}
	return { db, typeId: type.id, tagIds };
}

const idsOf = (tags: { id: string }[] | undefined) => (tags ?? []).map((t) => t.id).sort();

describe('listContentItems tags', () => {
	it('gives each item its own tags, and none to an untagged item', async () => {
		const { db, typeId, tagIds } = await seed();
		const one = (await createContentItem(db, {
			contentTypeSlug: 'post',
			title: 'One',
			fields: {},
			tagIds: [tagIds[0], tagIds[1]]
		}))!;
		const two = (await createContentItem(db, {
			contentTypeSlug: 'post',
			title: 'Two',
			fields: {}
		}))!;

		const { items } = await listContentItems(db, typeId);

		expect(idsOf(items.find((i) => i.id === one.id)?.tags)).toEqual([tagIds[0], tagIds[1]].sort());
		expect(items.find((i) => i.id === two.id)?.tags).toEqual([]);
	});

	it('property: saving a listed item with the tags it was listed with keeps them', async () => {
		const { db, typeId, tagIds } = await seed();
		const item = (await createContentItem(db, {
			contentTypeSlug: 'post',
			title: 'Post',
			fields: {}
		}))!;

		await fc.assert(
			fc.asyncProperty(fc.subarray(tagIds), async (chosen) => {
				await updateContentItem(db, item.id, { tagIds: chosen });
				const listed = (await listContentItems(db, typeId)).items[0];

				await updateContentItem(db, item.id, {
					title: 'Typo fixed',
					tagIds: listed.tags!.map((t) => t.id)
				});

				expect(idsOf(await getItemTags(db, item.id))).toEqual([...chosen].sort());
			}),
			{ numRuns: 25 }
		);
	});
});

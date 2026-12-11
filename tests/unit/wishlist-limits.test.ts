import { beforeEach, describe, expect, it } from 'vitest';
import type { D1Database } from '@cloudflare/workers-types';
import {
	MAX_ITEMS_PER_WISHLIST,
	MAX_WISHLISTS_PER_USER,
	addItem,
	createProduct,
	createWishlist,
	deleteAddress,
	deleteWishlist,
	getOwnerWishlist,
	getPublicWishlist,
	giftTarget,
	removeItem,
	replaceAddress,
	saveAddress,
	setWishlistAddress,
	updateItem,
	updateWishlist,
	validateGiftCheckout
} from '@nebulakit/commerce';
import { createSqliteD1 } from '../helpers/sqlite-d1';

let db: D1Database;
let tee: string;
const A = 'limits-alice';
const B = 'limits-bob';
const SEALED = { label: 'Home', sealed: 'sealed-blob', country: 'US' };

beforeEach(async () => {
	db = createSqliteD1([
		'0023_commerce.sql',
		'0025_commerce_settings.sql',
		'0032_commerce_checkout_attempts.sql',
		'0037_wishlists.sql'
	]);
	tee = (await createProduct(db, { slug: 'tee', name: 'Tee', priceCents: 2500 })).id;
});

describe('wishlist limits and ownership edges', () => {
	it('stops at ten addresses, and only the owner can replace or delete one', async () => {
		for (let i = 0; i < 10; i++) await saveAddress(db, A, `addr-${i}`, SEALED);
		await expect(saveAddress(db, A, 'addr-x', SEALED)).rejects.toMatchObject({ status: 409 });
		expect(await replaceAddress(db, B, 'addr-0', SEALED)).toBe(false);
		expect(await deleteAddress(db, B, 'addr-0')).toBe(false);
		expect(await replaceAddress(db, A, 'addr-0', SEALED)).toBe(true);
		expect(await deleteAddress(db, A, 'addr-0')).toBe(true);
	});

	it('stops at the list cap and defaults the title', async () => {
		const first = await createWishlist(db, A, {});
		expect((await getOwnerWishlist(db, A, first))?.title).toBe('My wishlist');
		for (let i = 1; i < MAX_WISHLISTS_PER_USER; i++) await createWishlist(db, A, { title: `L${i}` });
		await expect(createWishlist(db, A, { title: 'one too many' })).rejects.toMatchObject({
			status: 409
		});
	});

	it('updates settings, treats an empty patch as an ownership check, refuses strangers', async () => {
		const id = await createWishlist(db, A, { title: 'Mine' });
		expect(await updateWishlist(db, A, id, { showCountry: true, surprise: false })).toBe(true);
		expect(await updateWishlist(db, A, id, {})).toBe(true);
		expect(await updateWishlist(db, B, id, {})).toBe(false);
		expect(await updateWishlist(db, B, id, { title: 'Stolen' })).toBe(false);
		expect(await deleteWishlist(db, B, id)).toBe(false);
		expect(await setWishlistAddress(db, B, id, null)).toBe(false);
		expect(await deleteWishlist(db, A, id)).toBe(true);
	});

	it('shows the country only when the owner allows it', async () => {
		await saveAddress(db, A, 'home', SEALED);
		const id = await createWishlist(db, A, { title: 'Open' });
		expect(await setWishlistAddress(db, A, id, 'home')).toBe(true);
		const token = (await getOwnerWishlist(db, A, id))!.shareToken;
		expect((await getPublicWishlist(db, token))?.country ?? null).toBeNull();
		await updateWishlist(db, A, id, { showCountry: true });
		expect((await getPublicWishlist(db, token))?.country).toBe('US');
	});

	it('stops at the item cap, and strangers cannot touch items', async () => {
		const id = await createWishlist(db, A, { title: 'Big' });
		const itemId = (await addItem(db, A, id, { productId: tee }))!;
		expect(await addItem(db, B, id, { productId: tee })).toBeNull();
		expect(await updateItem(db, B, id, itemId, { quantity: 2 })).toBe(false);
		expect(await removeItem(db, B, id, itemId)).toBe(false);
		await db
			.prepare(
				`INSERT INTO wishlist_items (id, wishlist_id, product_id, quantity_wanted)
				 SELECT 'bulk-' || n, ?, ?, 1 FROM (WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM s WHERE n < ?) SELECT n FROM s)`
			)
			.bind(id, tee, MAX_ITEMS_PER_WISHLIST)
			.run();
		await expect(addItem(db, A, id, { productId: tee })).rejects.toMatchObject({ status: 409 });
	});

	it('answers a malformed or unknown token the same way', async () => {
		expect(await giftTarget(db, 'short')).toBeNull();
		expect(await giftTarget(db, 'A'.repeat(24))).toBeNull();
	});

	it('rejects a gift body with no email key or a non-object', () => {
		expect(validateGiftCheckout(null).ok).toBe(false);
		expect(validateGiftCheckout({ items: [] }).ok).toBe(false);
		expect(validateGiftCheckout({ email: 5, items: [{ itemId: 'x', quantity: 1 }] }).ok).toBe(false);
	});
});

describe('a database that reports no change count', () => {
	// Some D1 results carry no meta; every write must read that as "nothing changed".
	const silent = {
		prepare: () => {
			const stmt = {
				bind: () => stmt,
				run: async () => ({}),
				first: async () => ({ ok: 1, n: 0 }),
				all: async () => ({ results: [] })
			};
			return stmt;
		}
	} as unknown as D1Database;

	it('reports false rather than crashing', async () => {
		expect(await replaceAddress(silent, A, 'x', SEALED)).toBe(false);
		expect(await deleteAddress(silent, A, 'x')).toBe(false);
		expect(await updateWishlist(silent, A, 'x', { title: 't' })).toBe(false);
		expect(await deleteWishlist(silent, A, 'x')).toBe(false);
		expect(await setWishlistAddress(silent, A, 'x', null)).toBe(false);
		expect(await setWishlistAddress(silent, A, 'x', 'addr')).toBe(false);
		expect(await updateItem(silent, A, 'x', 'i', { quantity: 2, note: 'n', priority: 1, options: { a: 'b' } })).toBe(false);
		expect(await removeItem(silent, A, 'x', 'i')).toBe(false);
	});
});

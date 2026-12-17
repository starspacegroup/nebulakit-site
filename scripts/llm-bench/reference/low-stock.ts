import type { D1Database } from '@cloudflare/workers-types';

export async function lowStock(
	db: D1Database,
	threshold: number,
	limit = 10
): Promise<{ id: number; name: string; stock: number }[]> {
	const { results } = await db
		.prepare(
			'SELECT id, name, stock FROM products WHERE archived = 0 AND stock <= ? ORDER BY stock ASC, name ASC LIMIT ?'
		)
		.bind(threshold, limit)
		.all<{ id: number; name: string; stock: number }>();
	return results;
}

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { POST } from '../../src/routes/api/auth/password/+server';
import { createResetToken, consumeResetToken } from '../../src/lib/server/password-reset';
import { createAuthSession, getAuthSession } from '../../src/lib/utils/db';
import { createSessionUser } from '../../src/lib/utils/session';
import { createSqliteD1 } from '../helpers/sqlite-d1';

const user = (id: string) =>
	createSessionUser({ id, email: `${id}@example.com`, name: id, is_admin: 0 } as any);

describe('changing the password while signed in', () => {
	it('keeps only the session that made the change, and leaves other accounts alone', async () => {
		await fc.assert(
			fc.asyncProperty(fc.nat(4), fc.nat(3), async (others, bystanders) => {
				const db = createSqliteD1();
				for (const id of ['me', 'them']) {
					await db
						.prepare('INSERT INTO users (id, email, name) VALUES (?, ?, ?)')
						.bind(id, `${id}@example.com`, id)
						.run();
				}
				const current = await createAuthSession(db, user('me'));
				const elsewhere: string[] = [];
				for (let i = 0; i < others; i++) elsewhere.push(await createAuthSession(db, user('me')));
				const theirs: string[] = [];
				for (let i = 0; i < bystanders; i++) theirs.push(await createAuthSession(db, user('them')));
				const myLink = (await createResetToken(db, 'me'))!;
				const theirLink = (await createResetToken(db, 'them'))!;

				const response = await POST({
					cookies: { get: () => current },
					locals: { user: user('me') },
					platform: { env: { DB: db } },
					request: new Request('http://localhost/api/auth/password', {
						method: 'POST',
						body: JSON.stringify({
							password: 'EvenStronger123!',
							confirmPassword: 'EvenStronger123!'
						})
					})
				} as any);

				expect(response.status).toBe(200);
				expect(await getAuthSession(db, current)).not.toBeNull();
				for (const token of elsewhere) expect(await getAuthSession(db, token)).toBeNull();
				for (const token of theirs) expect(await getAuthSession(db, token)).not.toBeNull();
				expect(await consumeResetToken(db, myLink)).toBeNull();
				expect(await consumeResetToken(db, theirLink)).toBe('them');
			}),
			{ numRuns: 8 }
		);
	});
});

import fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createSqliteD1 } from '../helpers/sqlite-d1';
import { CHAT_LIMITS, VOICE_LIMITS, hitLimits } from '../../src/lib/server/request-limit';

const createRealtimeSession = vi.fn(async () => ({ token: 'ephemeral' }));
const streamChatCompletion = vi.fn(async function* () {
	yield { type: 'content', content: 'hi' };
});
vi.mock('$lib/services/openai-chat', () => ({
	formatMessagesForOpenAI: (m: unknown) => m,
	getEnabledOpenAIKey: vi.fn(async () => ({ apiKey: 'k', voiceEnabled: true })),
	streamChatCompletion,
	createRealtimeSession
}));

function event(db: unknown, userId: string) {
	return {
		platform: { env: { DB: db } },
		locals: { user: { id: userId } },
		request: new Request('http://localhost/api/chat/stream', {
			method: 'POST',
			body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }] })
		})
	} as never;
}

const routes = [
	{
		name: 'chat stream',
		load: () => import('../../src/routes/api/chat/stream/+server'),
		limits: CHAT_LIMITS,
		paid: streamChatCompletion
	},
	{
		name: 'voice session',
		load: () => import('../../src/routes/api/chat/voice/session/+server'),
		limits: VOICE_LIMITS,
		paid: createRealtimeSession
	}
];

describe.each(routes)('$name rate limit', ({ load, limits, paid }) => {
	beforeEach(() => paid.mockClear());

	it('refuses with 429 and spends nothing once the window is used', async () => {
		const { POST } = await load();
		const db = createSqliteD1();
		for (let i = 0; i < limits[0].max; i++) {
			const res = await POST(event(db, 'u1'));
			expect(res.status).toBe(200);
			await res.text();
		}
		const refused = await POST(event(db, 'u1'));
		expect(refused.status).toBe(429);
		expect(Number(refused.headers.get('Retry-After'))).toBeGreaterThan(0);
		expect((await refused.json()).message).toContain('limit');
		expect(paid).toHaveBeenCalledTimes(limits[0].max);
	});

	it('counts each account separately', async () => {
		const { POST } = await load();
		const db = createSqliteD1();
		for (let i = 0; i <= limits[0].max; i++) await (await POST(event(db, 'u1'))).text();
		expect((await POST(event(db, 'u2'))).status).toBe(200);
	});
});

describe('chat limits (property)', () => {
	it('never allows more than the short and daily maximums in one day', async () => {
		const day = 86_400_000;
		await fc.assert(
			fc.asyncProperty(
				fc.array(fc.integer({ min: 0, max: day - 1 }), { maxLength: 60 }),
				async (offsets) => {
					const db = createSqliteD1();
					const limits = [
						{ scope: 'p:10m', max: 3, windowSeconds: 600 },
						{ scope: 'p:day', max: 8, windowSeconds: 86_400 }
					];
					const perWindow = new Map<number, number>();
					let total = 0;
					for (const at of offsets.sort((a, b) => a - b)) {
						if (!(await hitLimits(db as never, limits, 'u', at)).allowed) continue;
						const window = Math.floor(at / 600_000);
						perWindow.set(window, (perWindow.get(window) ?? 0) + 1);
						total++;
					}
					expect(total).toBeLessThanOrEqual(8);
					for (const n of perWindow.values()) expect(n).toBeLessThanOrEqual(3);
				}
			),
			{ numRuns: 40 }
		);
	});

	it('keeps chat and voice scopes apart from each other', () => {
		const scopes = [...CHAT_LIMITS, ...VOICE_LIMITS].map((l) => l.scope);
		expect(new Set(scopes).size).toBe(scopes.length);
	});
});

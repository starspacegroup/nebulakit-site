import { render, screen, within } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import {
	WHERE,
	describeWeights,
	formatDay,
	formatSeconds,
	formatSpeed,
	rankModels,
	taskCell,
	type BenchModel,
	type BenchTask
} from '../../src/lib/llm-benchmarks';
import Page from '../../src/routes/llm-benchmarks/+page.svelte';

// The page reads only these fields; the layout's own data is not part of this route.
const pageData = (d: { generatedAt: string | null; tasks: BenchTask[]; models: BenchModel[] }) =>
	({ data: d as never });
import results from '../../src/lib/llm-benchmark-results.json';

function model(id: string, passed: number, checks: number, tps: number | null, extra: Partial<BenchModel> = {}): BenchModel {
	return {
		id,
		kind: 'local',
		runtime: 'Ollama',
		hardware: 'GPU',
		thinking: false,
		temperature: 0,
		ranAt: '2026-12-17T00:00:00Z',
		summary: {
			tasksPassed: passed,
			tasks: 2,
			checksPassed: checks,
			checks: 10,
			medianTokensPerSecond: tps,
			medianWallMs: 2500,
			outputTokens: 100
		},
		results: [
			{ task: 'a', passed: passed > 0, checks: [{ name: 'x', ok: passed > 0, detail: '' }, { name: 'y', ok: true, detail: '' }] },
			{ task: 'b', passed: false, checks: [{ name: 'z', ok: false, detail: 'got 1' }] }
		],
		...extra
	};
}

const TASKS: BenchTask[] = [
	{ id: 'a', title: 'Task A', skill: 'Skill A', limits: 'Limit A.', promptHash: 'h1', prompt: 'p' },
	{ id: 'b', title: 'Task B', skill: 'Skill B', limits: 'Limit B.', promptHash: 'h2', prompt: 'p' }
];

describe('rankModels', () => {
	it('orders by tasks passed, then checks passed, then speed, and keeps ties in input order', () => {
		const ranked = rankModels([
			model('slow-low', 1, 5, 10),
			model('top', 2, 4, 5),
			model('fast-low', 1, 5, 90),
			model('more-checks', 1, 8, 1),
			model('tie-1', 0, 0, null),
			model('tie-2', 0, 0, null)
		]);
		expect(ranked.map((m) => m.id)).toEqual(['top', 'more-checks', 'fast-low', 'slow-low', 'tie-1', 'tie-2']);
	});

	it('does not change its input', () => {
		const input = [model('a', 0, 0, 1), model('b', 2, 9, 1)];
		rankModels(input);
		expect(input.map((m) => m.id)).toEqual(['a', 'b']);
	});
});

describe('taskCell', () => {
	it('reports pass, fail with the failed checks, and missing', () => {
		const m = model('m', 1, 5, 10);
		expect(taskCell(m, 'a')).toMatchObject({ state: 'pass', checksPassed: 2, checks: 2 });
		const fail = taskCell(m, 'b');
		expect(fail).toMatchObject({ state: 'fail', checksPassed: 0, checks: 1 });
		expect(fail.state === 'fail' && fail.failed[0].detail).toBe('got 1');
		expect(taskCell(m, 'nope')).toEqual({ state: 'missing' });
	});
});

describe('formatting', () => {
	it('describes weights, with a fallback per kind', () => {
		expect(describeWeights(model('m', 0, 0, 1, { parameters: '8.2B', quantization: 'Q4_K_M' }))).toBe('8.2B · Q4_K_M');
		expect(describeWeights(model('m', 0, 0, 1, { parameters: '3B' }))).toBe('3B');
		expect(describeWeights(model('m', 0, 0, 1))).toBe('unknown');
		expect(describeWeights(model('m', 0, 0, 1, { kind: 'api' }))).toBe('API');
		expect(describeWeights(model('m', 0, 0, 1, { kind: 'cli' }))).toBe('Claude Code');
		expect(WHERE).toEqual({ local: 'Local', api: 'API', cli: 'Claude Code' });
	});

	it('formats speed, time and dates, and says n/a rather than invent a number', () => {
		expect(formatSpeed(117.84)).toBe('117.8 tok/s');
		expect(formatSpeed(null)).toBe('n/a');
		expect(formatSpeed(undefined)).toBe('n/a');
		expect(formatSeconds(2500)).toBe('2.5 s');
		expect(formatSeconds(null)).toBe('n/a');
		expect(formatDay('2026-12-17T23:59:00Z')).toBe('17 Dec 2026');
		expect(formatDay(null)).toBe('never');
		expect(formatDay('garbage')).toBe('unknown');
	});
});

describe('/llm-benchmarks page', () => {
	it('says plainly that nothing has run when there are no models', () => {
		render(Page, pageData({ generatedAt: null, tasks: TASKS, models: [] }));
		expect(screen.getByRole('status')).toHaveTextContent(/No model has been run yet/);
		expect(screen.queryByRole('table')).toBeNull();
		expect(screen.getByRole('heading', { name: /how it is measured/i })).toBeInTheDocument();
	});

	it('renders a row per model and a cell per task, with failures listed', () => {
		const models = [model('qwen-x', 1, 3, 100.5, { parameters: '8B', quantization: 'Q4' }), model('api-y', 0, 0, null, { kind: 'api', hardware: null })];
		render(Page, pageData({ generatedAt: '2026-12-17T00:00:00Z', tasks: TASKS, models }));
		const results = within(screen.getByRole('region', { name: 'Results by model' }));
		expect(results.getByText('qwen-x')).toBeInTheDocument();
		expect(results.getByText('8B · Q4')).toBeInTheDocument();
		expect(results.getByText('100.5 tok/s')).toBeInTheDocument();
		expect(results.getAllByText('n/a').length).toBeGreaterThan(0);
		const grid = within(screen.getByRole('region', { name: 'Results by task' }));
		expect(grid.getAllByText('Passed').length).toBe(1);
		expect(grid.getAllByText('Failed').length).toBe(3);
		expect(screen.getByText(/qwen-x: 1 failed task/)).toBeInTheDocument();
		expect(screen.getAllByText(/z: got 1/).length).toBe(2);
		expect(screen.getByText('Limit A.', { exact: false })).toBeInTheDocument();
	});

	it('says no API model has run when only local models are present', () => {
		render(Page, pageData({ generatedAt: '2026-12-17T00:00:00Z', tasks: TASKS, models: [model('m', 1, 3, 1)] }));
		expect(screen.getByText(/No API model has been run yet/)).toBeInTheDocument();
	});
});

describe('the committed results file', () => {
	it('is consistent: summaries match the results they summarise', () => {
		for (const m of results.models as unknown as BenchModel[]) {
			const passed = m.results.filter((r) => r.passed).length;
			expect(m.summary.tasksPassed, `${m.id} tasks`).toBe(passed);
			expect(m.summary.tasks, `${m.id} task count`).toBe(m.results.length);
			const checks = m.results.flatMap((r) => r.checks);
			expect(m.summary.checksPassed, `${m.id} checks`).toBe(checks.filter((c) => c.ok).length);
			expect(m.summary.checks).toBe(checks.length);
			for (const r of m.results) {
				expect(r.passed, `${m.id}/${r.task}`).toBe(r.checks.length > 0 && r.checks.every((c) => c.ok));
			}
		}
	});

	it('only names tasks that the file defines', () => {
		const ids = new Set(results.tasks.map((t) => t.id));
		for (const m of results.models as unknown as BenchModel[]) {
			for (const r of m.results) expect(ids.has(r.task), `${m.id}/${r.task}`).toBe(true);
		}
	});
});

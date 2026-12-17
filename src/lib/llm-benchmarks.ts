/**
 * Shapes and helpers for /llm-benchmarks.
 *
 * The numbers are not written here or in the page. `bun run bench:llm`
 * (scripts/llm-bench/run.mjs) asks each model every task, grades the answers by
 * running them, and writes src/lib/llm-benchmark-results.json. The page renders that
 * file and nothing else, so a stale run shows in the date it carries.
 */

export type BenchCheck = { name: string; ok: boolean; detail: string };

export type BenchTaskResult = {
	task: string;
	passed: boolean;
	checks: BenchCheck[];
	error?: string;
	inputTokens?: number | null;
	outputTokens?: number | null;
	wallMs?: number | null;
	tokensPerSecond?: number | null;
};

export type BenchModel = {
	id: string;
	kind: 'local' | 'api' | 'cli';
	runtime: string;
	parameters?: string | null;
	quantization?: string | null;
	family?: string | null;
	digest?: string | null;
	hardware: string | null;
	thinking: boolean | null;
	temperature: number | null;
	maxOutputTokens?: number;
	contextTokens?: number | null;
	ranAt: string;
	summary: {
		tasksPassed: number;
		tasks: number;
		checksPassed: number;
		checks: number;
		medianTokensPerSecond: number | null;
		medianWallMs: number | null;
		outputTokens: number;
	};
	results: BenchTaskResult[];
};

export type BenchTask = {
	id: string;
	title: string;
	skill: string;
	limits: string;
	promptHash: string;
	prompt: string;
};

export type BenchData = {
	schema: number;
	generatedAt: string | null;
	tasks: BenchTask[];
	models: BenchModel[];
};

/** Most tasks passed first, then most checks passed, then fastest. Ties keep the input order. */
export function rankModels(models: readonly BenchModel[]): BenchModel[] {
	return models
		.map((model, index) => ({ model, index }))
		.sort(
			(a, b) =>
				b.model.summary.tasksPassed - a.model.summary.tasksPassed ||
				b.model.summary.checksPassed - a.model.summary.checksPassed ||
				(b.model.summary.medianTokensPerSecond ?? 0) - (a.model.summary.medianTokensPerSecond ?? 0) ||
				a.index - b.index
		)
		.map((entry) => entry.model);
}

export type Cell =
	| { state: 'missing' }
	| { state: 'pass' | 'fail'; checksPassed: number; checks: number; failed: BenchCheck[] };

/** One cell of the model-by-task grid. */
export function taskCell(model: BenchModel, taskId: string): Cell {
	const result = model.results.find((r) => r.task === taskId);
	if (!result) return { state: 'missing' };
	return {
		state: result.passed ? 'pass' : 'fail',
		checksPassed: result.checks.filter((c) => c.ok).length,
		checks: result.checks.length,
		failed: result.checks.filter((c) => !c.ok)
	};
}

/** "3.2B · Q4_K_M", or the service name when there is nothing to say about the weights. */
export function describeWeights(model: BenchModel): string {
	const parts = [model.parameters, model.quantization].filter(Boolean) as string[];
	if (parts.length) return parts.join(' · ');
	return model.kind === 'api' ? 'API' : model.kind === 'cli' ? 'Claude Code' : 'unknown';
}

export function formatSpeed(tokensPerSecond: number | null | undefined): string {
	return typeof tokensPerSecond === 'number' ? `${tokensPerSecond.toFixed(1)} tok/s` : 'n/a';
}

export function formatSeconds(ms: number | null | undefined): string {
	return typeof ms === 'number' ? `${(ms / 1000).toFixed(1)} s` : 'n/a';
}

/** "17 Dec 2026", always UTC so the server and the browser agree. */
export function formatDay(iso: string | null | undefined): string {
	if (!iso) return 'never';
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return 'unknown';
	return date.toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
}

export const WHERE: Record<BenchModel['kind'], string> = {
	local: 'Local',
	api: 'API',
	cli: 'Claude Code'
};

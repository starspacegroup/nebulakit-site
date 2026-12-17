// @ts-nocheck: plain Node script, not part of the app build.
/**
 * LLM benchmark runner. Asks each model every task in tasks.mjs, grades the answer
 * by running it, and merges the result into src/lib/llm-benchmark-results.json,
 * which the /llm-benchmarks page renders. The page has no other source of numbers.
 *
 *   bun run bench:llm -- --ollama qwen3:8b,llama3.2:3b
 *   ANTHROPIC_API_KEY=... bun run bench:llm -- --anthropic claude-haiku-5-5
 *
 * Options:
 *   --ollama a,b       local models served by Ollama (default host http://127.0.0.1:11434)
 *   --anthropic a,b    API models; needs ANTHROPIC_API_KEY. Each task is one billed request.
 *   --claude-code a,b  Claude Code in print mode, no tools (e.g. sonnet,haiku); uses the signed-in
 *                      account's plan usage. Temperature and thinking are the CLI's defaults.
 *   --tasks id,id      run a subset
 *   --think            let a thinking model think; stored as "<model> (thinking)" with a 16384 token budget
 *   --hardware "text"  what the local models ran on (default read from nvidia-smi)
 *   --dry              print what would run and exit
 *
 * Re-running a model replaces its earlier entry. Other models are kept.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	askAnthropic,
	askClaudeCode,
	askOllama,
	extractCode,
	hasFence,
	grade,
	promptHash,
	repoRoot,
	summarize,
	writeSolution
} from './lib.mjs';
import { TASKS } from './tasks.mjs';

const args = process.argv.slice(2);
const opt = (name) => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 ? args[i + 1] : undefined;
};
const flag = (name) => args.includes(`--${name}`);
const list = (v) =>
	v
		? v
				.split(',')
				.map((s) => s.trim())
				.filter(Boolean)
		: [];

const outFile = join(repoRoot, 'src/lib/llm-benchmark-results.json');
const host = process.env.OLLAMA_HOST?.startsWith('http')
	? process.env.OLLAMA_HOST
	: 'http://127.0.0.1:11434';
const tasks = opt('tasks') ? TASKS.filter((t) => list(opt('tasks')).includes(t.id)) : TASKS;
const ollamaModels = list(opt('ollama'));
const apiModels = list(opt('anthropic'));
const claudeModels = list(opt('claude-code'));
const think = flag('think');
// A thinking model spends output tokens on its reasoning, so it gets a larger budget.
const maxTokens = think ? 16384 : 4096;
const numCtx = think ? 20480 : 8192;

function hardware() {
	if (opt('hardware')) return opt('hardware');
	try {
		const names = execFileSync(
			'nvidia-smi',
			['--query-gpu=name,memory.total', '--format=csv,noheader'],
			{ encoding: 'utf8' }
		)
			.trim()
			.split('\n');
		return names.join(' + ');
	} catch {
		return 'unknown';
	}
}

async function ollamaInfo(model) {
	const r = await fetch(`${host}/api/show`, { method: 'POST', body: JSON.stringify({ model }) });
	const j = r.ok ? await r.json() : {};
	const tags = await (await fetch(`${host}/api/tags`)).json();
	const entry = (tags.models ?? []).find((m) => m.name === model || m.model === model);
	return {
		parameters: j.details?.parameter_size ?? null,
		quantization: j.details?.quantization_level ?? null,
		family: j.details?.family ?? null,
		digest: entry?.digest?.slice(0, 12) ?? null
	};
}

const read = () =>
	existsSync(outFile)
		? JSON.parse(readFileSync(outFile, 'utf8'))
		: { schema: 1, generatedAt: null, tasks: [], models: [] };

async function runModel({ id, kind, ask, meta, maxTokens }) {
	const runDir = join(
		repoRoot,
		'.llm-outputs/llm-bench',
		`${Date.now()}-${id.replace(/[^a-z0-9.-]/gi, '_')}`
	);
	const results = [];
	for (const task of tasks) {
		process.stdout.write(`  ${task.id} ... `);
		let answer;
		try {
			answer = await ask(task.prompt);
		} catch (thrown) {
			const why = thrown instanceof Error ? thrown.message : String(thrown);
			console.log(`ERROR ${why}`);
			results.push({
				task: task.id,
				passed: false,
				error: why,
				checks: [{ name: 'model answered', ok: false, detail: why }]
			});
			continue;
		}
		const code = extractCode(answer.reply);
		const path = writeSolution(runDir, task, code);
		let { checks } = await grade(task, path);
		if (!hasFence(answer.reply) && !checks.every((c) => c.ok)) {
			// Say why the file did not load, instead of reporting a syntax error in prose.
			const cut = maxTokens && answer.outputTokens >= maxTokens ? `; the reply stopped at the ${maxTokens} token limit` : '';
			checks = [{ name: 'replied with a code block', ok: false, detail: `no code block in the reply${cut}` }];
		}
		const passed = checks.length > 0 && checks.every((c) => c.ok);
		console.log(
			`${passed ? 'PASS' : 'FAIL'}  ${checks.filter((c) => c.ok).length}/${checks.length}  ${answer.tokensPerSecond ?? '?'} tok/s`
		);
		results.push({
			task: task.id,
			passed,
			checks,
			inputTokens: answer.inputTokens,
			outputTokens: answer.outputTokens,
			wallMs: answer.wallMs,
			tokensPerSecond: answer.tokensPerSecond
		});
	}
	return {
		id,
		kind,
		...meta,
		ranAt: new Date().toISOString(),
		summary: summarize(results),
		results
	};
}

const plan = [...ollamaModels.map((m) => `local   ${m}`), ...apiModels.map((m) => `api     ${m}`),
	...claudeModels.map((m) => `claude  ${m}`)
];
if (!plan.length) {
	console.error('Nothing to run. Pass --ollama, --anthropic and/or --claude-code. See the header of this file.');
	process.exit(2);
}
console.log(`Tasks: ${tasks.map((t) => t.id).join(', ')}\n${plan.join('\n')}`);
if (flag('dry')) process.exit(0);

const data = read();
data.tasks = TASKS.map((t) => ({
	id: t.id,
	title: t.title,
	skill: t.skill,
	limits: t.limits,
	promptHash: promptHash(t.prompt),
	prompt: t.prompt
}));
const hw = hardware();

for (const model of ollamaModels) {
	console.log(`\n${model} (local)`);
	const info = await ollamaInfo(model);
	const id = think ? `${model} (thinking)` : model;
	const entry = await runModel({
		id,
		kind: 'local',
		maxTokens,
		ask: (prompt) => askOllama({ host, model, prompt, think, numCtx, numPredict: maxTokens }),
		meta: { runtime: 'Ollama', ...info, hardware: hw, thinking: think, temperature: 0, maxOutputTokens: maxTokens, contextTokens: numCtx }
	});
	data.models = [...data.models.filter((m) => m.id !== id), entry];
}

if (apiModels.length) {
	const apiKey = process.env.ANTHROPIC_API_KEY;
	if (!apiKey) {
		console.error('\nANTHROPIC_API_KEY is not set, so the API models were not run.');
		process.exit(3);
	}
	for (const model of apiModels) {
		console.log(`\n${model} (API)`);
		const entry = await runModel({
			id: model,
			kind: 'api',
			maxTokens: 4096,
			ask: (prompt) => askAnthropic({ apiKey, model, prompt }),
			meta: { runtime: 'Anthropic API', hardware: null, thinking: false, temperature: 0, maxOutputTokens: 4096, contextTokens: null }
		});
		data.models = [...data.models.filter((m) => m.id !== model), entry];
	}
}

for (const alias of claudeModels) {
	console.log(`\n${alias} (Claude Code)`);
	let resolved = null;
	const entry = await runModel({
		id: alias,
		kind: 'cli',
		maxTokens: null,
		ask: async (prompt) => {
			const a = await askClaudeCode({ model: alias, prompt });
			resolved = a.resolvedModel ?? resolved;
			return a;
		},
		meta: { runtime: 'Claude Code (print mode, no tools)', hardware: null, thinking: null, temperature: null }
	});
	entry.id = resolved ?? alias;
	data.models = [...data.models.filter((m) => m.id !== entry.id), entry];
}

data.generatedAt = new Date().toISOString();
writeFileSync(outFile, JSON.stringify(data, null, '\t') + '\n');
console.log(`\nWrote ${outFile}`);

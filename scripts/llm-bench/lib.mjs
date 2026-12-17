// @ts-nocheck: plain Node script, not part of the app build.
/**
 * Shared pieces of the LLM benchmark: pulling code out of a reply, grading it in a
 * sandboxed child process, calling model providers, and summarising results.
 */
import { spawn } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import ts from 'typescript';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const repoRoot = resolve(here, '../..');

/** The code in a model's reply: the first fenced block, else the reply itself. */
export function extractCode(reply) {
	const text = String(reply ?? '');
	const fence = text.match(/```[a-zA-Z0-9_+-]*[ \t]*\r?\n([\s\S]*?)```/);
	return (fence ? fence[1] : text).replace(/\s+$/, '') + '\n';
}

/** Did the reply contain a fenced code block, as the prompts ask? */
export const hasFence = (reply) => /```[a-zA-Z0-9_+-]*[ \t]*\r?\n[\s\S]*?```/.test(String(reply ?? ''));

/** Short stable id for a prompt, so a result says which wording it answered. */
export const promptHash = (prompt) =>
	createHash('sha256').update(prompt).digest('hex').slice(0, 12);

/**
 * Grade a solution file in a child process that cannot reach the network, write
 * outside a directory it is given, or start other processes.
 */
export function grade(task, solutionPath, { timeoutMs = 20000 } = {}) {
	// TypeScript is transpiled the way the app build does it (unused imports dropped), not
	// stripped by Node, which keeps `import { RequestHandler }` and would fail a valid file.
	if (task.language === 'ts') {
		const js = ts.transpileModule(readFileSync(solutionPath, 'utf8'), {
			compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
		}).outputText;
		const outDir = join(repoRoot, '.llm-outputs/llm-bench/transpiled');
		mkdirSync(outDir, { recursive: true });
		solutionPath = join(outDir, `${createHash('sha256').update(js).digest('hex').slice(0, 16)}.mjs`);
		writeFileSync(solutionPath, js);
	}
	return new Promise((resolveGrade) => {
		const child = spawn(
			process.execPath,
			[
				'--permission',
				`--allow-fs-read=${repoRoot}`,
				join(here, 'grade-child.mjs'),
				task.id,
				solutionPath
			],
			{ cwd: repoRoot, stdio: ['ignore', 'pipe', 'pipe'] }
		);
		let out = '';
		let err = '';
		const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
		child.stdout.on('data', (d) => (out += d));
		child.stderr.on('data', (d) => (err += d));
		child.on('close', (code, signal) => {
			clearTimeout(timer);
			const line = out.trim().split('\n').pop() ?? '';
			try {
				const { checks } = JSON.parse(line);
				resolveGrade({ checks });
			} catch {
				const why =
					signal === 'SIGKILL'
						? `timed out after ${timeoutMs} ms`
						: `grader exited ${code}: ${err.trim().slice(0, 300)}`;
				resolveGrade({ checks: [{ name: 'loads and runs', ok: false, detail: why }] });
			}
		});
	});
}

export function writeSolution(dir, task, code) {
	const path = join(dir, task.file);
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, code);
	return path;
}

/** POST JSON and parse the JSON reply, with no client-side timeout. */
function postJson(url, body) {
	return new Promise((resolve, reject) => {
		const u = new URL(url);
		const req = (u.protocol === 'https:' ? httpsRequest : httpRequest)(
			u,
			{ method: 'POST', headers: { 'content-type': 'application/json' }, timeout: 0 },
			(res) => {
				let text = '';
				res.on('data', (d) => (text += d));
				res.on('end', () => {
					if (res.statusCode >= 400) return reject(new Error(`ollama ${res.statusCode}: ${text.slice(0, 200)}`));
					try {
						resolve(JSON.parse(text));
					} catch {
						reject(new Error(`ollama sent something that is not JSON: ${text.slice(0, 120)}`));
					}
				});
			}
		);
		req.on('error', reject);
		req.end(JSON.stringify(body));
	});
}

/** Ollama: temperature 0, fixed seed, thinking off, so a rerun asks the same thing. */
export async function askOllama({
	host,
	model,
	prompt,
	think = false,
	numCtx = 8192,
	numPredict = 4096
}) {
	const started = performance.now();
	// node:http, not fetch: fetch gives up waiting for response headers after five minutes,
	// and a thinking model can take longer than that with streaming off.
	const j = await postJson(`${host}/api/chat`, {
		model,
		stream: false,
		think,
		messages: [{ role: 'user', content: prompt }],
		options: { temperature: 0, seed: 7, num_ctx: numCtx, num_predict: numPredict }
	});
	const wallMs = performance.now() - started;
	const evalNs = j.eval_duration ?? 0;
	return {
		reply: j.message?.content ?? '',
		inputTokens: j.prompt_eval_count ?? null,
		outputTokens: j.eval_count ?? null,
		wallMs: Math.round(wallMs),
		// Decode speed as Ollama reports it: output tokens over generation time only.
		tokensPerSecond: evalNs > 0 && j.eval_count ? +(j.eval_count / (evalNs / 1e9)).toFixed(1) : null
	};
}

/**
 * Claude Code in print mode, as a plain model: no tools, no user settings or hooks, no MCP
 * servers, no saved session, and a working directory with no CLAUDE.md above it. Uses the
 * signed-in Claude Code account, so it spends that plan's usage rather than API credit.
 * Temperature and thinking are the CLI's own; neither can be set from here.
 */
export function askClaudeCode({ model, prompt, timeoutMs = 600000 }) {
	const cwd = join(tmpdir(), 'llm-bench-cwd');
	mkdirSync(cwd, { recursive: true });
	const started = performance.now();
	return new Promise((resolve, reject) => {
		const child = spawn(
			'claude',
			[
				'-p',
				'--model', model,
				'--tools', '',
				'--setting-sources', '',
				'--disable-slash-commands',
				'--strict-mcp-config',
				'--no-session-persistence',
				'--output-format', 'json'
			],
			{ cwd, stdio: ['pipe', 'pipe', 'pipe'] }
		);
		let out = '';
		let err = '';
		const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
		child.stdout.on('data', (d) => (out += d));
		child.stderr.on('data', (d) => (err += d));
		child.on('error', reject);
		child.on('close', () => {
			clearTimeout(timer);
			let j;
			try {
				j = JSON.parse(out);
			} catch {
				return reject(new Error(`claude printed no JSON: ${(out || err).slice(0, 200)}`));
			}
			if (j.is_error) return reject(new Error(`claude: ${String(j.result ?? j.api_error).slice(0, 200)}`));
			const usage = j.usage ?? {};
			const output = usage.output_tokens ?? null;
			const apiMs = j.duration_api_ms || performance.now() - started;
			resolve({
				reply: j.result ?? '',
				resolvedModel: Object.keys(j.modelUsage ?? {})[0] ?? null,
				// Everything the model was sent: Claude Code's own system prompt plus the task.
				inputTokens: (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0),
				outputTokens: output,
				wallMs: Math.round(performance.now() - started),
				// Output tokens over API time, so it includes the network, as for the API.
				tokensPerSecond: output ? +(output / (apiMs / 1000)).toFixed(1) : null
			});
		});
		child.stdin.end(prompt);
	});
}

/** Anthropic Messages API. Needs ANTHROPIC_API_KEY. Temperature 0. */
export async function askAnthropic({ apiKey, model, prompt }) {
	const started = performance.now();
	const res = await fetch('https://api.anthropic.com/v1/messages', {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			'x-api-key': apiKey,
			'anthropic-version': '2023-06-01'
		},
		body: JSON.stringify({
			model,
			max_tokens: 4096,
			temperature: 0,
			messages: [{ role: 'user', content: prompt }]
		})
	});
	if (!res.ok) throw new Error(`anthropic ${res.status}: ${(await res.text()).slice(0, 200)}`);
	const j = await res.json();
	const wallMs = performance.now() - started;
	const reply = (j.content ?? [])
		.filter((b) => b.type === 'text')
		.map((b) => b.text)
		.join('');
	const out = j.usage?.output_tokens ?? null;
	return {
		reply,
		inputTokens: j.usage?.input_tokens ?? null,
		outputTokens: out,
		wallMs: Math.round(wallMs),
		// API models do not report decode time alone; this includes network and queueing.
		tokensPerSecond: out ? +(out / (wallMs / 1000)).toFixed(1) : null
	};
}

export const median = (xs) => {
	const v = xs.filter((x) => typeof x === 'number').sort((a, b) => a - b);
	if (!v.length) return null;
	const m = Math.floor(v.length / 2);
	return v.length % 2 ? v[m] : +((v[m - 1] + v[m]) / 2).toFixed(1);
};

/** Roll one model's task results up into the numbers the page shows. */
export function summarize(taskResults) {
	const tasks = taskResults.length;
	const passed = taskResults.filter((t) => t.passed).length;
	const checks = taskResults.flatMap((t) => t.checks);
	return {
		tasksPassed: passed,
		tasks,
		checksPassed: checks.filter((c) => c.ok).length,
		checks: checks.length,
		medianTokensPerSecond: median(taskResults.map((t) => t.tokensPerSecond)),
		medianWallMs: median(taskResults.map((t) => t.wallMs)),
		outputTokens: taskResults.reduce((s, t) => s + (t.outputTokens ?? 0), 0)
	};
}

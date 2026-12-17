<script lang="ts">
	import SharingMeta from '$lib/components/SharingMeta.svelte';
	import CodeBlock from '$lib/ui/CodeBlock.svelte';
	import { site } from '$lib/site.config';
	import {
		WHERE,
		describeWeights,
		formatDay,
		formatSeconds,
		formatSpeed,
		taskCell
	} from '$lib/llm-benchmarks';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	const hardware = $derived([...new Set(data.models.map((m) => m.hardware).filter(Boolean))]);
	const hasApi = $derived(data.models.some((m) => m.kind === 'api'));

	const reproduce = `bun install
bun run bench:llm -- --ollama qwen3:8b,llama3.2:3b
ANTHROPIC_API_KEY=… bun run bench:llm -- --anthropic <model-id>`;
</script>

<SharingMeta
	title="LLM benchmarks · {site.name}"
	description="How well local and API language models write code for {site.name}: six graded tasks, every answer run for real, every number from a committed results file."
/>

<section class="bench">
	<h1>LLM benchmarks</h1>
	<p class="lede">
		How well a language model writes code the way {site.name} is written. Each model gets six tasks. We
		run what it writes and count the checks that pass.
	</p>

	{#if data.models.length === 0}
		<p class="notice" role="status">
			No model has been run yet. Run <code>bun run bench:llm</code> to produce the first results.
		</p>
	{:else}
		<p class="meta">
			Last run {formatDay(data.generatedAt)}. {data.models.length}
			{data.models.length === 1 ? 'model' : 'models'}.
			{#if !hasApi}No API model has been run yet.{/if}
		</p>

		<h2 id="results">Results</h2>
		<!-- A scrolling region must take focus so a keyboard can scroll it. -->
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div class="scroll" role="region" aria-label="Results by model" tabindex="0">
			<table>
				<thead>
					<tr>
						<th scope="col">Model</th>
						<th scope="col">Where</th>
						<th scope="col" class="num">Tasks passed</th>
						<th scope="col" class="num">Checks passed</th>
						<th scope="col" class="num">Speed</th>
						<th scope="col" class="num">Time per task</th>
					</tr>
				</thead>
				<tbody>
					{#each data.models as model (model.id)}
						<tr>
							<th scope="row">
								{model.id}
								<span class="sub">{describeWeights(model)}</span>
							</th>
							<td>{WHERE[model.kind]}</td>
							<td class="num">{model.summary.tasksPassed} of {model.summary.tasks}</td>
							<td class="num">{model.summary.checksPassed} of {model.summary.checks}</td>
							<td class="num">{formatSpeed(model.summary.medianTokensPerSecond)}</td>
							<td class="num">{formatSeconds(model.summary.medianWallMs)}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
		<p class="note">
			Speed is the median over the tasks. For local models it is Ollama's decode speed. For API
			and Claude Code models it is output tokens over API time, so it includes the network.
		</p>

		<h2 id="by-task">By task</h2>
		<!-- A scrolling region must take focus so a keyboard can scroll it. -->
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div class="scroll" role="region" aria-label="Results by task" tabindex="0">
			<table>
				<thead>
					<tr>
						<th scope="col">Model</th>
						{#each data.tasks as task (task.id)}
							<th scope="col" class="num">{task.title}</th>
						{/each}
					</tr>
				</thead>
				<tbody>
					{#each data.models as model (model.id)}
						<tr>
							<th scope="row">{model.id}</th>
							{#each data.tasks as task (task.id)}
								{@const cell = taskCell(model, task.id)}
								<td class="num">
									{#if cell.state === 'missing'}
										<span class="quiet">not run</span>
									{:else}
										<span class={cell.state}>
											<span aria-hidden="true">{cell.state === 'pass' ? '✓' : '✕'}</span>
											<span class="sr">{cell.state === 'pass' ? 'Passed' : 'Failed'}</span>
											{cell.checksPassed}/{cell.checks}
										</span>
									{/if}
								</td>
							{/each}
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
		<p class="note">
			A task passes only when every one of its checks passes. The fraction is checks passed out of
			checks run. A file that fails to load counts as one check, failed.
		</p>

		<h2 id="failures">What went wrong</h2>
		<p class="note">The first failed checks for each model, as the grader reported them.</p>
		{#each data.models as model (model.id)}
			{@const failing = model.results.filter((r) => !r.passed)}
			<details class="failures">
				<summary
					>{model.id}: {failing.length} failed {failing.length === 1 ? 'task' : 'tasks'}</summary
				>
				{#if failing.length === 0}
					<p class="quiet">Every task passed.</p>
				{:else}
					<ul>
						{#each failing as result (result.task)}
							<li>
								<strong>{data.tasks.find((t) => t.id === result.task)?.title ?? result.task}</strong
								>
								<ul>
									{#each result.checks.filter((c) => !c.ok).slice(0, 4) as failed (failed.name)}
										<li>{failed.name}{failed.detail ? `: ${failed.detail}` : ''}</li>
									{/each}
								</ul>
							</li>
						{/each}
					</ul>
				{/if}
			</details>
		{/each}
	{/if}

	<h2 id="method">How it is measured</h2>
	<ul class="plain">
		<li>
			Each task asks for one file and gives the model the rules it needs. The grader runs the file:
			it calls the function, applies the SQL on top of this site's real migrations, compiles the
			component, or reads the CSS.
		</li>
		<li>
			Graded code runs in a child process with no network, no file writes and no further processes.
			A grader that hangs is stopped after 20 seconds.
		</li>
		<li>
			Each grader is tested against a known good answer and several known bad ones before it is
			used. A model never grades a model.
		</li>
		<li>
			One attempt per task. Local and API models: temperature 0, 4096 output tokens at most, and a fixed seed where the runtime has one.
			{#if data.models.some((m) => m.kind === 'local')}
				Local models run through Ollama with an 8192 token context and thinking off, so their speeds
				compare. A row marked "(thinking)" ran with thinking on and 16384 output tokens.
			{/if}
		</li>
		{#if data.models.some((m) => m.kind === 'cli')}
			<li>
				Claude Code rows run <code>claude -p</code> with no tools, no user settings or hooks and no
				project instructions. The model still receives Claude Code's own system prompt, and the
				CLI sets temperature and thinking, so those rows are not settings-matched to the others.
			</li>
		{/if}
		{#if hardware.length}
			<li>Local hardware: {hardware.join('; ')}. Other programs may share that GPU.</li>
		{/if}
	</ul>

	<h3 id="tasks">The tasks</h3>
	<ul class="plain">
		{#each data.tasks as task (task.id)}
			<li>
				<strong>{task.title}.</strong>
				{task.skill}. {task.limits}
			</li>
		{/each}
	</ul>

	<h2 id="limits">What this does not tell you</h2>
	<ul class="plain">
		<li>Six tasks and one attempt each is a small sample. A one-task gap is not a ranking.</li>
		<li>
			The checks are narrow. A pass means the file did what the checks ask, not that it is the best
			code.
		</li>
		<li>Only the model answers. There is no agent loop, no tools and no chance to retry.</li>
		<li>
			Nothing has been compared with SvelteKit, Deno Fresh or other frameworks yet. This page covers
			{site.name} only.
		</li>
	</ul>

	<h2 id="reproduce">Run it yourself</h2>
	<p class="note">
		The tasks, prompts, graders and answers are in <code>scripts/llm-bench/</code>. The results file
		is <code>src/lib/llm-benchmark-results.json</code>. A run replaces that model's earlier entry
		and keeps the others.
	</p>
	<CodeBlock code={reproduce} filename="terminal" />
</section>

<style>
	.bench {
		max-width: 64rem;
		margin: 0 auto;
		padding: var(--spacing-lg) var(--spacing-md) var(--spacing-2xl);
		color: var(--color-text);
	}
	h1 {
		margin: 0 0 var(--spacing-xs);
		overflow-wrap: anywhere;
	}
	h2 {
		margin: var(--spacing-xl) 0 var(--spacing-sm);
		font-size: 1.25rem;
	}
	h3 {
		margin: var(--spacing-lg) 0 var(--spacing-sm);
		font-size: 1.05rem;
	}
	.lede,
	.meta,
	.note,
	.quiet,
	.sub {
		color: var(--color-text-secondary);
	}
	.lede {
		margin: 0 0 var(--spacing-md);
	}
	.meta,
	.note {
		margin: var(--spacing-sm) 0 0;
	}
	.notice {
		padding: var(--spacing-md);
		border: 1px solid var(--color-border);
		border-radius: 0.5rem;
		background: var(--color-surface);
	}
	.scroll {
		overflow-x: auto;
		border: 1px solid var(--color-border);
		border-radius: 0.5rem;
		background: var(--color-surface);
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 0.95rem;
	}
	th,
	td {
		padding: var(--spacing-sm) var(--spacing-md);
		border-bottom: 1px solid var(--color-border);
		text-align: left;
		vertical-align: top;
	}
	thead th {
		white-space: nowrap;
		font-weight: 600;
	}
	tbody tr:last-child th,
	tbody tr:last-child td {
		border-bottom: 0;
	}
	tbody th {
		font-weight: 600;
		white-space: nowrap;
	}
	.num {
		text-align: right;
		white-space: nowrap;
	}
	.sub {
		display: block;
		font-weight: 400;
		font-size: 0.85rem;
	}
	.pass {
		color: var(--color-success);
	}
	.fail {
		color: var(--color-danger);
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	.failures {
		margin-top: var(--spacing-sm);
		padding: var(--spacing-sm) var(--spacing-md);
		border: 1px solid var(--color-border);
		border-radius: 0.5rem;
		background: var(--color-surface);
	}
	.failures summary {
		cursor: pointer;
		font-weight: 600;
	}
	.failures ul {
		margin: var(--spacing-sm) 0 0;
		padding-left: var(--spacing-lg);
	}
	.failures li {
		overflow-wrap: anywhere;
	}
	.plain {
		margin: 0;
		padding-left: var(--spacing-lg);
		display: flex;
		flex-direction: column;
		gap: var(--spacing-xs);
	}
	code {
		overflow-wrap: anywhere;
	}
</style>

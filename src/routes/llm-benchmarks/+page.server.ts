import results from '$lib/llm-benchmark-results.json';
import { rankModels, type BenchData } from '$lib/llm-benchmarks';
import type { PageServerLoad } from './$types';

/** /llm-benchmarks — public. Renders the committed results file; it runs no model. */
export const load: PageServerLoad = ({ setHeaders }) => {
	setHeaders({ 'cache-control': 'public, max-age=300' });
	const data = results as unknown as BenchData;
	return {
		generatedAt: data.generatedAt,
		tasks: data.tasks,
		models: rankModels(data.models)
	};
};

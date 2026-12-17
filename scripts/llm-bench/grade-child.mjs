// @ts-nocheck: plain Node script, not part of the app build.
/**
 * Grades one solution file. Run it only through `grade()` in lib.mjs, which starts
 * it under `node --permission` (read-only files, no network, no child processes).
 *
 *   node --permission --allow-fs-read=<repo> grade-child.mjs <task-id> <solution-path>
 *
 * Prints one JSON line: { checks: [{ name, ok, detail }] }.
 */
import { pathToFileURL } from 'node:url';
import { taskById } from './tasks.mjs';

const [, , id, solution] = process.argv;
const task = taskById(id);
let checks;
if (!task) {
	checks = [{ name: 'task exists', ok: false, detail: `no task ${id}` }];
} else {
	try {
		// The solution is imported by file URL so a path with spaces still resolves.
		checks = await task.grade(task.language === 'ts' ? pathToFileURL(solution).href : solution);
	} catch (thrown) {
		checks = [
			{
				name: 'loads and runs',
				ok: false,
				detail: thrown instanceof Error ? thrown.message : String(thrown)
			}
		];
	}
}
process.stdout.write(JSON.stringify({ checks }) + '\n');
process.exit(0);

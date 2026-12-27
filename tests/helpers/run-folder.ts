import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

const PREFIX = "tingbok-tests-";

/**
 * Gives a test run a temporary folder of its own and deletes it when the run ends. Tests and the programs
 * they start go on using `os.tmpdir()`, which reads `TMPDIR`, so whatever they leave behind goes with the
 * folder. Without it, one full run left thousands of folders in `/tmp`.
 *
 * Vitest runs the setup of every project in one process, before its workers start and inherit the
 * environment. The first project makes the folder and the others find it. It is deleted at the very end of
 * the process, when the workers and the servers they started are gone.
 */
export default function setup(): void {
	if (basename(tmpdir()).startsWith(PREFIX)) return;
	const folder = mkdtempSync(join(tmpdir(), PREFIX));
	process.env.TMPDIR = folder;
	process.on("exit", () => {
		try {
			rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
		} catch (error) {
			// Not a reason to fail a run whose tests passed.
			console.warn(`Could not delete ${folder}:`, error);
		}
	});
}

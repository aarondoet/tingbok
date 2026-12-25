/**
 * Fails when an official plugin (`plugins/`) or the fixture that stands in for one reached an artefact of the
 * default build: the app build or the files of the runtime image. Official plugins are installed by the
 * operator. The root's package.json and package-lock.json name them as workspaces, so their contents are not
 * checked.
 * Usage: node scripts/check-no-official-plugins.ts <directory>...
 */
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { type Finding, findMarkers } from "./check-no-mock.ts";
import { officialId, testedPlugins } from "./official/folders.ts";

const ROOT_MANIFESTS = new Set(["package.json", "package-lock.json"]);

/** Finds the plugin ids in the files under `root`. */
export function findPlugins(root: string, ids: readonly string[]): Finding[] {
	return findMarkers(root, ids, {
		skipContent: (name, depth) => depth === 1 && ROOT_MANIFESTS.has(name),
	});
}

/** Whether `root` holds the built app: `build/` itself or the image's app folder. Without it there is nothing to check. */
export const holdsApp = (root: string): boolean =>
	["server.js", "build/server.js"].some((file) => existsSync(join(root, file)));

if (import.meta.main) {
	const roots = process.argv.slice(2);
	if (roots.length === 0) {
		console.error(
			"Usage: node scripts/check-no-official-plugins.ts <directory>...",
		);
		process.exit(2);
	}
	const empty = roots.filter((root) => !holdsApp(root));
	if (empty.length > 0) {
		console.error(`::error::No built app in ${empty.join(", ")}.`);
		process.exit(2);
	}
	const ids = testedPlugins(resolve(import.meta.dirname, "..")).map(officialId);
	const findings = roots.flatMap((root) => findPlugins(root, ids));
	for (const finding of findings) {
		console.error(
			`::error::An official plugin is in the default build: ${finding.path} (${finding.in} contains "${finding.marker}")`,
		);
	}
	if (findings.length > 0) process.exit(1);
	console.log(`None of ${ids.join(", ")} in ${roots.join(", ")}.`);
}

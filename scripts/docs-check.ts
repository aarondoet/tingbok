/*
 * Checks that the documentation is complete (CI job `docs:completeness-check`): every page of core and of the
 * built-in and official plugins exists in English and German, with a valid front matter, the same headings and links that
 * reach their target. The rules are in `src/lib/docs/check.ts`. The npm script also runs the cheat-sheet test,
 * which fails when a block type lacks documentation.
 * Usage: node scripts/docs-check.ts
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { plugins as configured } from "../plugins.config.ts";
import { checkDocs } from "../src/lib/docs/check.ts";
import type { DocFile } from "../src/lib/docs/library.ts";
import { officialPlugins } from "./official/folders.ts";
import { pluginDocFiles } from "../src/lib/plugin-runtime/build/docs.ts";
import { loadPluginFolders } from "../src/lib/plugin-runtime/build/sources.ts";

/** Core's pages (`docs/<locale>/*.md`) and those of the built-in and official plugins (`docs/` in their folder). */
export function docFiles(root: string): {
	files: DocFile[];
	plugins: string[];
} {
	const core = ["en", "de"].flatMap((locale) => {
		const dir = join(root, "docs", locale);
		return readdirSync(dir)
			.filter((name) => name.endsWith(".md"))
			.map((name) => ({
				locale,
				page: name.slice(0, -".md".length),
				text: readFileSync(join(dir, name), "utf8"),
			}));
	});
	const documented = [
		...loadPluginFolders(root, configured).filter(({ id }) =>
			id.startsWith("builtin:"),
		),
		...loadPluginFolders(root, officialPlugins(root)),
	];
	const guides = documented.flatMap(({ id, dir }) =>
		pluginDocFiles(dir, { dir: "docs" }).map(({ locale, page, file }) => ({
			plugin: id,
			locale,
			page,
			text: readFileSync(file, "utf8"),
		})),
	);
	return {
		files: [...core, ...guides],
		plugins: documented.map(({ id }) => id),
	};
}

if (import.meta.main) {
	const { files, plugins } = docFiles(join(import.meta.dirname, ".."));
	const problems = checkDocs(files, { plugins });
	for (const problem of problems) console.error(`error: ${problem}`);
	if (problems.length > 0) process.exit(1);
	console.log(`The documentation is complete (${files.length} files).`);
}

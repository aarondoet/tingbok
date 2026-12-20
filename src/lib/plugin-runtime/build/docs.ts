/*
 * The documentation files of a plugin folder: `<docs.dir>/<locale>/<page>.md`.
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** A Markdown page of a plugin's guide. */
export type PluginDocFile = { locale: string; page: string; file: string };

/** The pages under a plugin's documentation folder, by locale and name; none when it has no folder. */
export function pluginDocFiles(
	dir: string,
	docs: { dir: string } | undefined,
): PluginDocFile[] {
	if (docs === undefined) return [];
	const root = join(dir, docs.dir);
	if (!existsSync(root)) return [];
	return readdirSync(root, { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name)
		.sort()
		.flatMap((locale) =>
			readdirSync(join(root, locale))
				.filter((name) => name.endsWith(".md"))
				.sort()
				.map((name) => ({
					locale,
					page: name.slice(0, -".md".length),
					file: join(root, locale, name),
				})),
		);
}

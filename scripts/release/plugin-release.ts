/**
 * The plugin steps of the release workflows:
 * - `node scripts/release/plugin-release.ts tags <base>`: prints the tags of the official plugins whose
 *   version changed since the commit `base`, one per line;
 * - `node scripts/release/plugin-release.ts notes <tag> <repository>`: prints the GitHub Release notes of a
 *   plugin's tag (`plugins/feeds/v1.2.0`). Exits with 1 when the tag does not name the plugin's current
 *   version, or when the changelog has no section for it.
 */
import { execFileSync } from "node:child_process";
import { pluginNotes, pluginOfTag, releasedPlugins } from "./plugins.ts";

/** The version of a plugin at a commit, or undefined when the commit does not have the plugin. */
export function versionAt(
	root: string,
	commit: string,
	folder: string,
): string | undefined {
	try {
		const text = execFileSync(
			"git",
			["show", `${commit}:${folder}/package.json`],
			{ cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
		);
		return (JSON.parse(text) as { version: string }).version;
	} catch {
		return undefined;
	}
}

/** The GitHub Release notes of a plugin's tag: its changelog section and how to install it. */
export function pluginReleaseNotes(
	root: string,
	tag: string,
	repository: string,
): string {
	const plugin = pluginOfTag(root, tag);
	if (!plugin)
		throw new Error(`${tag} does not name the current version of a plugin`);
	const notes = pluginNotes(root, plugin);
	if (notes === undefined)
		throw new Error(
			`${plugin.folder}/CHANGELOG.md has no section for ${plugin.version}; a release needs its notes`,
		);
	return `${notes}\n\n### Installation\n\nThis plugin is not part of the Tingbok image. Add it to your own image with\n\n\`\`\`sh\ntingbok-build --plugin github.com/${repository}/${plugin.folder}@v${plugin.version}\n\`\`\`\n`;
}

if (import.meta.main) {
	const root = process.cwd();
	const [command, first, second] = process.argv.slice(2);
	if (command === "tags" && first) {
		// A wrong base would make every plugin look new, and so release none.
		execFileSync("git", ["rev-parse", "--verify", `${first}^{commit}`], {
			cwd: root,
			stdio: ["ignore", "ignore", "inherit"],
		});
		const released = releasedPlugins(root, (folder) =>
			versionAt(root, first, folder),
		);
		for (const { tag } of released) console.log(tag);
	} else if (command === "notes" && first && second) {
		try {
			process.stdout.write(pluginReleaseNotes(root, first, second));
		} catch (error) {
			console.error((error as Error).message);
			process.exitCode = 1;
		}
	} else {
		console.error(
			"Usage: plugin-release.ts tags <base> | notes <tag> <repository>",
		);
		process.exitCode = 2;
	}
}

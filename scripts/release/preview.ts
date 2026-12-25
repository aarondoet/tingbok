/**
 * `npm run release:preview [-- --bump major|minor|patch] [--json]`: shows what the next release
 * would be (the versions, release notes and tags of the app and the official plugins) without changing
 * anything. It applies the pending changesets in a temporary copy of the release-relevant files.
 */
import { execFileSync } from "node:child_process";
import {
	cpSync,
	existsSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { OFFICIAL_DIR, officialPlugins } from "../official/folders.ts";
import { extractSection, releaseImageTags } from "./notes.ts";
import { pluginNotes, type PluginRelease } from "./plugins.ts";
import { parseArgs, version } from "./version.ts";

export type AppPreview = {
	version: string;
	tag: string;
	notes: string;
	imageTags: string[];
};

export type Preview = {
	/** What is released, for a title: `v1.4.0, feeds v0.2.0`. */
	title: string;
	/** The app's release; undefined when only plugins are released. */
	app?: AppPreview;
	plugins: (PluginRelease & { notes: string })[];
};

/** A release in a few words: the app's tag, then each plugin with its version. */
export function releaseTitle(
	app: string | undefined,
	plugins: readonly PluginRelease[],
): string {
	return [
		...(app === undefined ? [] : [`v${app}`]),
		...plugins.map(({ folder, version }) => `${basename(folder)} v${version}`),
	].join(", ");
}

export function preview(
	root: string,
	bump?: "major" | "minor" | "patch",
): Preview | undefined {
	const copy = mkdtempSync(join(tmpdir(), "tingbok-release-"));
	try {
		for (const path of [
			"package.json",
			"package-lock.json",
			"CHANGELOG.md",
			".changeset",
			"scripts/release",
		]) {
			if (existsSync(join(root, path)))
				cpSync(join(root, path), join(copy, path), { recursive: true });
		}
		for (const dir of ["packages", "tools"]) {
			if (!existsSync(join(root, dir))) continue;
			for (const name of readdirSync(join(root, dir))) {
				const manifest = join(dir, name, "package.json");
				if (existsSync(join(root, manifest)))
					cpSync(join(root, manifest), join(copy, manifest));
			}
		}
		for (const folder of officialPlugins(root)) {
			cpSync(join(root, folder), join(copy, OFFICIAL_DIR, basename(folder)), {
				recursive: true,
				filter: (path) => !path.includes("/node_modules"),
			});
		}
		const git = (...args: string[]) =>
			execFileSync("git", args, { cwd: copy, stdio: "ignore" });
		git("init", "-q", "-b", "master");
		git("add", "-A");
		git(
			"-c",
			"user.name=release-preview",
			"-c",
			"user.email=preview@localhost",
			"commit",
			"-q",
			"-m",
			"preview",
		);
		const next = version(copy, { bump, lock: false });
		if (next === undefined) return undefined;
		const { app, plugins } = next;
		return {
			title: releaseTitle(app, plugins),
			app:
				app === undefined
					? undefined
					: {
							version: app,
							tag: `v${app}`,
							notes:
								extractSection(
									readFileSync(join(copy, "CHANGELOG.md"), "utf8"),
									app,
								) ?? "",
							imageTags: releaseImageTags(app),
						},
			plugins: plugins.map((plugin) => ({
				...plugin,
				notes: pluginNotes(copy, plugin) ?? "",
			})),
		};
	} finally {
		rmSync(copy, { recursive: true, force: true });
	}
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	const result = preview(process.cwd(), parseArgs(args).bump);
	if (args.includes("--json")) {
		console.log(JSON.stringify(result ?? null));
	} else if (!result) {
		console.log("Nothing to release: there are no pending changesets.");
	} else {
		console.log(`Next release: ${result.title}\n`);
		if (result.app) {
			console.log(`Image tags: ${result.app.imageTags.join(", ")}\n`);
			console.log(`Release notes:\n\n${result.app.notes}`);
		}
		for (const { tag, notes } of result.plugins)
			console.log(`\nPlugin release ${tag}:\n\n${notes}`);
	}
}

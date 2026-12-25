/**
 * CI job `changeset-check`: a pull request passes when it adds a changeset, or when it carries the
 * `no-changeset` label (changes that users and admins do not notice). A change to an official plugin
 * needs a changeset that names the plugin's package, because the plugin is released on its own.
 * Usage (in CI): LABELS="a,b" BASE=<base sha> node scripts/release/changeset-check.ts
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { changesetBumps } from "../official/changesets.ts";
import {
	isTestFile,
	OFFICIAL_DIR,
	officialPackage,
} from "../official/folders.ts";

export const NO_CHANGESET_LABEL = "no-changeset";

/** The packages of the official plugins whose shipped files are among the changed files. */
export function changedPlugins(changedFiles: readonly string[]): string[] {
	const packages = new Set<string>();
	for (const file of changedFiles) {
		const [dir, name, ...rest] = file.split("/");
		const path = rest.join("/");
		if (dir !== OFFICIAL_DIR || path === "") continue;
		if (path === "README.md" || isTestFile(path)) continue;
		packages.add(officialPackage(`${dir}/${name}`));
	}
	return [...packages].sort();
}

export function checkChangeset(
	labels: string[],
	addedFiles: string[],
	/** The official plugins the pull request changes, and the packages its changesets name. */
	plugins: { changed: readonly string[]; named: ReadonlySet<string> } = {
		changed: [],
		named: new Set(),
	},
): { ok: boolean; message: string } {
	if (labels.includes(NO_CHANGESET_LABEL)) {
		return {
			ok: true,
			message: `The "${NO_CHANGESET_LABEL}" label is set; no changeset needed.`,
		};
	}
	const changesets = addedFiles.filter(
		(file) =>
			/^\.changeset\/[^/]+\.md$/.test(file) && file !== ".changeset/README.md",
	);
	const unnamed = plugins.changed.filter((pkg) => !plugins.named.has(pkg));
	if (changesets.length > 0 && unnamed.length > 0) {
		return {
			ok: false,
			message: `This pull request changes ${unnamed.join(", ")}, but none of its changesets names ${unnamed.length === 1 ? "it" : "them"}. An official plugin is released on its own: add a changeset for its package.`,
		};
	}
	if (changesets.length > 0) {
		return { ok: true, message: `Changeset: ${changesets.join(", ")}` };
	}
	return {
		ok: false,
		message: `This pull request has no changeset. Run \`npm run changeset\` and describe the change for users and admins, or add the "${NO_CHANGESET_LABEL}" label if they will not notice it.`,
	};
}

if (import.meta.main) {
	const labels = (process.env.LABELS ?? "").split(",").filter(Boolean);
	const diff = (...options: string[]) =>
		execFileSync(
			"git",
			["diff", "--name-only", ...options, `${process.env.BASE}...HEAD`],
			{ encoding: "utf8" },
		)
			.split("\n")
			.filter(Boolean);
	const added = diff("--diff-filter=A");
	const named = added
		.filter((file) => /^\.changeset\/[^/]+\.md$/.test(file) && existsSync(file))
		.flatMap((file) => Object.keys(changesetBumps(readFileSync(file, "utf8"))));
	const result = checkChangeset(labels, added, {
		changed: changedPlugins(diff("--no-renames")),
		named: new Set(named),
	});
	console.log(result.message);
	if (!result.ok) process.exit(1);
}

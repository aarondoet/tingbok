/*
 * The pending changesets, as far as the checks of the official plugins need them. No npm package is imported
 * here: the changeset job runs without `npm ci`.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type ChangesetBump = "major" | "minor" | "patch";
const LEVELS: readonly ChangesetBump[] = ["patch", "minor", "major"];

/** The packages a changeset names, with their bumps. */
export function changesetBumps(text: string): Record<string, ChangesetBump> {
	const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
	return Object.fromEntries(
		[
			...front.matchAll(/^["']?([^"'\s:]+)["']?:\s*(major|minor|patch)\s*$/gm),
		].map(([, name, bump]) => [name!, bump as ChangesetBump]),
	);
}

/** The highest pending bump of each package. */
export function pendingBumps(root: string): Map<string, ChangesetBump> {
	const bumps = new Map<string, ChangesetBump>();
	const dir = join(root, ".changeset");
	if (!existsSync(dir)) return bumps;
	for (const name of readdirSync(dir)) {
		if (!name.endsWith(".md") || name === "README.md") continue;
		const text = readFileSync(join(dir, name), "utf8");
		for (const [pkg, bump] of Object.entries(changesetBumps(text))) {
			const known = bumps.get(pkg);
			if (!known || LEVELS.indexOf(bump) > LEVELS.indexOf(known))
				bumps.set(pkg, bump);
		}
	}
	return bumps;
}

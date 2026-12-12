/**
 * `npm run docs:screenshots-check`: every page of the screenshot manifest has an image in
 * docs/screenshots/, and the README shows each of them and references no image that is missing.
 */
import { existsSync, readFileSync } from "node:fs";
import { manifest } from "./manifest.ts";

const DIR = "docs/screenshots";

/** The problems of a manifest, the README's text and the set of existing files; empty when fine. */
export function checkScreenshots(
	ids: readonly string[],
	readme: string,
	exists: (path: string) => boolean,
): string[] {
	const problems: string[] = [];
	const referenced = new Set(
		[...readme.matchAll(/\]\((docs\/screenshots\/[^)\s]+)\)/g)].map(
			(match) => match[1]!,
		),
	);
	for (const id of ids) {
		const path = `${DIR}/${id}.webp`;
		if (!exists(path))
			problems.push(
				`${path} is missing: run npm run screenshots -- --page ${id}`,
			);
		if (!referenced.has(path))
			problems.push(`The README does not show ${path}`);
	}
	for (const path of referenced) {
		if (!exists(path))
			problems.push(`The README references ${path}, which does not exist`);
	}
	return problems;
}

if (import.meta.main) {
	const problems = checkScreenshots(
		manifest.map((page) => page.id),
		readFileSync("README.md", "utf8"),
		existsSync,
	);
	for (const problem of problems) console.error(problem);
	process.exitCode = problems.length > 0 ? 1 : 0;
}

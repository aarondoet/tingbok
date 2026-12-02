/**
 * `npm run release:preview [-- --bump major|minor|patch] [--json]`: shows what the next release
 * would be (version, release notes, image tags) without changing anything. It applies the pending
 * changesets in a temporary copy of the release-relevant files.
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
import { join } from "node:path";
import { extractSection, releaseImageTags } from "./notes.ts";
import { parseArgs, version } from "./version.ts";

export type Preview = {
	version: string;
	tag: string;
	notes: string;
	imageTags: string[];
};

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
		const notes =
			extractSection(readFileSync(join(copy, "CHANGELOG.md"), "utf8"), next) ??
			"";
		return {
			version: next,
			tag: `v${next}`,
			notes,
			imageTags: releaseImageTags(next),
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
		console.log(`Next release: ${result.tag}\n`);
		console.log(`Image tags: ${result.imageTags.join(", ")}\n`);
		console.log(`Release notes:\n\n${result.notes}`);
	}
}

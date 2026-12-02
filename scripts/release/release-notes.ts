/**
 * `node scripts/release/release-notes.ts <version> <image>`: prints the GitHub Release notes of a
 * version. Exits with 1 when CHANGELOG.md has no section for it.
 */
import { readFileSync } from "node:fs";
import { releaseNotes } from "./notes.ts";

const [version, image] = process.argv.slice(2);
if (!version || !image) {
	console.error("Usage: release-notes.ts <version> <image>");
	process.exit(2);
}
const notes = releaseNotes(
	readFileSync("CHANGELOG.md", "utf8"),
	version,
	image,
);
if (notes === undefined) {
	console.error(
		`CHANGELOG.md has no section for ${version}; a release needs its notes.`,
	);
	process.exit(1);
}
process.stdout.write(notes);

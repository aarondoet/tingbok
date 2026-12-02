/**
 * `node scripts/release/summary.ts <preview.json> <title>`: renders a release preview (from
 * `preview.ts --json`) as Markdown for the workflow summary: version, image tags and notes.
 */
import { readFileSync } from "node:fs";
import type { Preview } from "./preview.ts";

export function previewMarkdown(
	preview: Preview | null,
	title: string,
): string {
	if (!preview)
		return `## ${title}\n\nNothing to release: there are no pending changesets.\n`;
	return [
		`## ${title}: ${preview.tag}`,
		"",
		`Image tags: ${preview.imageTags.map((tag) => `\`${tag}\``).join(", ")}`,
		"",
		"### Release notes",
		"",
		preview.notes.replace(/^### /gm, "#### "),
		"",
	].join("\n");
}

if (import.meta.main) {
	const [file, title = "Release"] = process.argv.slice(2);
	const preview = JSON.parse(readFileSync(file!, "utf8")) as Preview | null;
	process.stdout.write(previewMarkdown(preview, title));
}

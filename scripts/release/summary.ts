/**
 * `node scripts/release/summary.ts <preview.json> <title>`: renders a release preview (from
 * `preview.ts --json`) as Markdown for the workflow summary: versions, tags and notes.
 */
import { readFileSync } from "node:fs";
import type { Preview } from "./preview.ts";

export function previewMarkdown(
	preview: Preview | null,
	title: string,
): string {
	if (!preview)
		return `## ${title}\n\nNothing to release: there are no pending changesets.\n`;
	const { app, plugins } = preview;
	const notes = (text: string) => text.replace(/^### /gm, "#### ");
	return [
		`## ${title}: ${preview.title}`,
		"",
		...(app
			? [
					`Image tags: ${app.imageTags.map((tag) => `\`${tag}\``).join(", ")}`,
					"",
					"### Release notes",
					"",
					notes(app.notes),
					"",
				]
			: []),
		...plugins.flatMap((plugin) => [
			`### Plugin release \`${plugin.tag}\``,
			"",
			notes(plugin.notes),
			"",
		]),
	].join("\n");
}

if (import.meta.main) {
	const [file, title = "Release"] = process.argv.slice(2);
	const preview = JSON.parse(readFileSync(file!, "utf8")) as Preview | null;
	process.stdout.write(previewMarkdown(preview, title));
}

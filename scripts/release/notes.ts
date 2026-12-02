/**
 * Pure helpers for CHANGELOG.md and release notes. CHANGELOG.md is written by `changeset version`:
 * `# tingbok`, then one `## X.Y.Z` section per version (newest first) with `### Major Changes`,
 * `### Minor Changes` and `### Patch Changes`.
 */

const VERSION_HEADING = /^## (\d+\.\d+\.\d+)\s*$/;

/** The body of the `## <version>` section, without its heading; undefined when there is none. */
export function extractSection(
	changelog: string,
	version: string,
): string | undefined {
	const lines = changelog.split("\n");
	const start = lines.findIndex((line) => line.trim() === `## ${version}`);
	if (start === -1) return undefined;
	let end = lines.findIndex(
		(line, index) => index > start && /^## /.test(line),
	);
	if (end === -1) end = lines.length;
	const body = lines
		.slice(start + 1, end)
		.join("\n")
		.trim();
	return body === "" ? undefined : body;
}

/**
 * In the newest version section, moves every `Upgrade:` paragraph out of its entry into an
 * `### Upgrade notes` section at the top, so operators see what they must do first. An entry's
 * paragraph is its indented lines from `Upgrade:` up to the next blank line or entry.
 */
export function moveUpgradeNotes(changelog: string): string {
	const lines = changelog.split("\n");
	const start = lines.findIndex((line) => VERSION_HEADING.test(line));
	if (start === -1) return changelog;
	let end = lines.findIndex(
		(line, index) => index > start && /^## /.test(line),
	);
	if (end === -1) end = lines.length;

	const notes: string[] = [];
	const kept: string[] = [];
	const section = lines.slice(start + 1, end);
	for (let index = 0; index < section.length; index++) {
		const line = section[index]!;
		if (/^ {2}Upgrade:/.test(line)) {
			const paragraph = [line.slice(2)];
			while (
				index + 1 < section.length &&
				/^ {2}\S/.test(section[index + 1]!)
			) {
				paragraph.push(section[++index]!.slice(2));
			}
			notes.push(`- ${paragraph.join("\n  ").replace(/^Upgrade:\s*/, "")}`);
			// Drop the blank line that separated the paragraph from its entry.
			if (kept.at(-1) === "") kept.pop();
			continue;
		}
		kept.push(line);
	}
	if (notes.length === 0) return changelog;

	const upgrade = ["", "### Upgrade notes", "", ...notes];
	return [
		...lines.slice(0, start + 1),
		...upgrade,
		...kept,
		...lines.slice(end),
	].join("\n");
}

/** The image tags of a stable release: `X.Y.Z`, `X.Y`, `X` and `latest`. */
export function releaseImageTags(version: string): string[] {
	const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
	if (!match) throw new Error(`Not a stable release version: ${version}`);
	const [, major, minor] = match;
	return [version, `${major}.${minor}`, major!, "latest"];
}

/**
 * The GitHub Release notes of a version: its CHANGELOG.md section (upgrade notes first) followed by
 * the image tags. Undefined when the changelog has no section for the version, which must fail the
 * release: a release never exists without its notes.
 */
export function releaseNotes(
	changelog: string,
	version: string,
	image: string,
): string | undefined {
	const section = extractSection(changelog, version);
	if (section === undefined) return undefined;
	const tags = releaseImageTags(version)
		.map((tag) => `- \`${image}:${tag}\``)
		.join("\n");
	return `${section}\n\n### Container image\n\n${tags}\n`;
}

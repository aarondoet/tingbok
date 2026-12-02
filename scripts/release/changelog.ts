/**
 * The Changesets changelog generator: each changeset becomes one entry with its summary, written
 * for users and admins (no commit hashes, no dependency noise). An empty summary (a changeset that
 * only raises the bump) adds no entry. `Upgrade:` paragraphs are moved to the top of the version's
 * section afterwards by `moveUpgradeNotes` (scripts/release/notes.ts).
 */
type Changeset = { summary: string };

export async function getReleaseLine(changeset: Changeset): Promise<string> {
	const lines = changeset.summary
		.trim()
		.split("\n")
		.map((line) => line.trimEnd());
	if (lines[0] === "") return "";
	const [first, ...rest] = lines;
	return [`- ${first}`, ...rest.map((line) => (line ? `  ${line}` : ""))].join(
		"\n",
	);
}

export async function getDependencyReleaseLine(): Promise<string> {
	return "";
}

export default { getReleaseLine, getDependencyReleaseLine };

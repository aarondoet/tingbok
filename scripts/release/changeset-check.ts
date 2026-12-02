/**
 * CI job `changeset-check`: a pull request passes when it adds a changeset, or when it carries the
 * `no-changeset` label (changes that users and admins do not notice).
 * Usage (in CI): LABELS="a,b" BASE=<base sha> node scripts/release/changeset-check.ts
 */
import { execFileSync } from "node:child_process";

export const NO_CHANGESET_LABEL = "no-changeset";

export function checkChangeset(
	labels: string[],
	addedFiles: string[],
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
	const added = execFileSync(
		"git",
		["diff", "--name-only", "--diff-filter=A", `${process.env.BASE}...HEAD`],
		{ encoding: "utf8" },
	)
		.split("\n")
		.filter(Boolean);
	const result = checkChangeset(labels, added);
	console.log(result.message);
	if (!result.ok) process.exit(1);
}

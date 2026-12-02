import { describe, expect, it } from "vitest";
import changelog, {
	getDependencyReleaseLine,
	getReleaseLine,
} from "../../../scripts/release/changelog.ts";
import {
	extractSection,
	moveUpgradeNotes,
	releaseImageTags,
	releaseNotes,
} from "../../../scripts/release/notes.ts";

const CHANGELOG = `# tingbok

## 1.2.0

### Minor Changes

- Added a filter by meeting type.

  Upgrade: set \`FILTER=on\` to keep
  the old default.

- Added CSV export.

### Patch Changes

- Fixed the date picker.

  Upgrade: clear the browser cache.

## 1.1.0

### Minor Changes

- Added search.

  Upgrade: an older note that stays where it is.
`;

describe("changelog generator", () => {
	it("writes one entry per changeset without commit hashes", async () => {
		expect(
			await getReleaseLine({ summary: "Added X.\n\nUpgrade: do Y.  \n" }),
		).toBe("- Added X.\n\n  Upgrade: do Y.");
		expect(await getReleaseLine({ summary: "  \n" })).toBe("");
		expect(await getDependencyReleaseLine()).toBe("");
		expect(changelog.getReleaseLine).toBe(getReleaseLine);
	});
});

describe("moveUpgradeNotes", () => {
	it("collects the newest version's upgrade paragraphs into a section at its top", () => {
		const moved = moveUpgradeNotes(CHANGELOG);
		expect(extractSection(moved, "1.2.0")).toBe(
			[
				"### Upgrade notes",
				"",
				"- set `FILTER=on` to keep",
				"  the old default.",
				"- clear the browser cache.",
				"",
				"### Minor Changes",
				"",
				"- Added a filter by meeting type.",
				"",
				"- Added CSV export.",
				"",
				"### Patch Changes",
				"",
				"- Fixed the date picker.",
			].join("\n"),
		);
		expect(extractSection(moved, "1.1.0")).toContain(
			"  Upgrade: an older note that stays where it is.",
		);
	});

	it("leaves a changelog without upgrade notes or versions unchanged", () => {
		const plain = "# tingbok\n\n## 0.1.0\n\n### Patch Changes\n\n- Fixed X.\n";
		expect(moveUpgradeNotes(plain)).toBe(plain);
		expect(moveUpgradeNotes("# tingbok\n")).toBe("# tingbok\n");
	});

	it("handles a single version as the last section", () => {
		const single =
			"# tingbok\n\n## 0.1.0\n\n### Patch Changes\n\n- Fixed X.\n\n  Upgrade: restart.\n";
		expect(moveUpgradeNotes(single)).toBe(
			"# tingbok\n\n## 0.1.0\n\n### Upgrade notes\n\n- restart.\n\n### Patch Changes\n\n- Fixed X.\n",
		);
	});
});

describe("extractSection", () => {
	it("returns a version's section, or undefined when it is missing or empty", () => {
		expect(extractSection(CHANGELOG, "1.1.0")).toMatch(
			/^### Minor Changes\n\n- Added search\./,
		);
		expect(extractSection(CHANGELOG, "9.9.9")).toBeUndefined();
		expect(
			extractSection("# tingbok\n\n## 1.0.0\n\n## 0.9.0\n- x\n", "1.0.0"),
		).toBeUndefined();
	});
});

describe("releaseImageTags", () => {
	it("lists the moving tags of a stable release", () => {
		expect(releaseImageTags("1.4.2")).toEqual(["1.4.2", "1.4", "1", "latest"]);
	});

	it("rejects anything but a stable version", () => {
		expect(() => releaseImageTags("1.4.2-rc.1")).toThrow(/stable/);
	});
});

describe("releaseNotes", () => {
	it("is the version's section followed by its image tags", () => {
		const notes = releaseNotes(CHANGELOG, "1.1.0", "ghcr.io/o/tingbok")!;
		expect(notes).toMatch(/^### Minor Changes\n\n- Added search\./);
		expect(notes).toContain(
			"### Container image\n\n- `ghcr.io/o/tingbok:1.1.0`\n- `ghcr.io/o/tingbok:1.1`\n- `ghcr.io/o/tingbok:1`\n- `ghcr.io/o/tingbok:latest`\n",
		);
	});

	it("is undefined without a section, so the release fails", () => {
		expect(
			releaseNotes(CHANGELOG, "2.0.0", "ghcr.io/o/tingbok"),
		).toBeUndefined();
	});
});

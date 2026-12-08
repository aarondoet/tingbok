import {
	cpSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { preview } from "../../../scripts/release/preview.ts";
import { parseArgs } from "../../../scripts/release/version.ts";

/** A minimal copy of the repository's release setup with the given changesets. */
function fixture(changesets: Record<string, string>): string {
	const root = mkdtempSync(join(tmpdir(), "tingbok-release-test-"));
	writeFileSync(
		join(root, "package.json"),
		JSON.stringify({
			name: "tingbok",
			version: "0.3.1",
			private: true,
			workspaces: ["."],
		}),
	);
	cpSync(".changeset/config.json", join(root, ".changeset/config.json"));
	cpSync("scripts/release", join(root, "scripts/release"), { recursive: true });
	mkdirSync(join(root, "packages/sdk"), { recursive: true });
	writeFileSync(
		join(root, "packages/sdk/package.json"),
		JSON.stringify({ name: "sdk", version: "1.0.0", private: true }),
	);
	mkdirSync(join(root, "packages/plugin-sdk"), { recursive: true });
	writeFileSync(
		join(root, "packages/plugin-sdk/package.json"),
		JSON.stringify({
			name: "@tingbok/plugin-sdk",
			version: "0.3.1",
			private: true,
		}),
	);
	for (const [name, content] of Object.entries(changesets)) {
		writeFileSync(join(root, ".changeset", `${name}.md`), content);
	}
	return root;
}

describe("release preview", () => {
	it("shows the next version, its notes and image tags without changing anything", () => {
		const root = fixture({
			feature:
				'---\n"tingbok": minor\n---\n\nAdded a feature.\n\nUpgrade: restart all instances.\n',
		});
		const before = readFileSync(join(root, "package.json"), "utf8");
		expect(preview(root)).toEqual({
			version: "0.4.0",
			tag: "v0.4.0",
			notes:
				"### Upgrade notes\n\n- restart all instances.\n\n### Minor Changes\n\n- Added a feature.",
			imageTags: ["0.4.0", "0.4", "0", "latest"],
		});
		expect(readFileSync(join(root, "package.json"), "utf8")).toBe(before);
	}, 60_000);

	it("raises the bump with --bump and reports nothing to release without changesets", () => {
		const root = fixture({
			fix: '---\n"tingbok": patch\n---\n\nFixed a bug.\n',
		});
		expect(preview(root, "major")?.version).toBe("1.0.0");
		expect(preview(fixture({}))).toBeUndefined();
	}, 60_000);
});

describe("parseArgs", () => {
	it("reads --bump and --no-lock", () => {
		expect(parseArgs([])).toEqual({ bump: undefined, lock: true });
		expect(parseArgs(["--bump", "minor", "--no-lock"])).toEqual({
			bump: "minor",
			lock: false,
		});
		expect(parseArgs(["--bump", ""])).toEqual({ bump: undefined, lock: true });
		expect(() => parseArgs(["--bump", "huge"])).toThrow(
			/--bump must be one of/,
		);
	});
});

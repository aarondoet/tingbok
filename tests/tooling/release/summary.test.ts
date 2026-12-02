import { describe, expect, it } from "vitest";
import { previewMarkdown } from "../../../scripts/release/summary.ts";

describe("previewMarkdown", () => {
	it("shows the version, the image tags and the notes one level down", () => {
		expect(
			previewMarkdown(
				{
					version: "1.2.0",
					tag: "v1.2.0",
					notes: "### Minor Changes\n\n- Added X.",
					imageTags: ["1.2.0", "latest"],
				},
				"release:cut",
			),
		).toBe(
			"## release:cut: v1.2.0\n\nImage tags: `1.2.0`, `latest`\n\n### Release notes\n\n#### Minor Changes\n\n- Added X.\n",
		);
	});

	it("says when there is nothing to release", () => {
		expect(previewMarkdown(null, "Release pull request")).toContain(
			"Nothing to release",
		);
	});
});

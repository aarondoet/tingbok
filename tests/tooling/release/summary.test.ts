import { describe, expect, it } from "vitest";
import { previewMarkdown } from "../../../scripts/release/summary.ts";

describe("previewMarkdown", () => {
	it("shows the version, the image tags and the notes one level down", () => {
		expect(
			previewMarkdown(
				{
					title: "v1.2.0",
					app: {
						version: "1.2.0",
						tag: "v1.2.0",
						notes: "### Minor Changes\n\n- Added X.",
						imageTags: ["1.2.0", "latest"],
					},
					plugins: [],
				},
				"release:cut",
			),
		).toBe(
			"## release:cut: v1.2.0\n\nImage tags: `1.2.0`, `latest`\n\n### Release notes\n\n#### Minor Changes\n\n- Added X.\n",
		);
	});

	it("shows the plugins, also without a release of the app", () => {
		expect(
			previewMarkdown(
				{
					title: "feeds v0.2.0",
					plugins: [
						{
							folder: "plugins/feeds",
							version: "0.2.0",
							tag: "plugins/feeds/v0.2.0",
							notes: "### Patch Changes\n\n- Fixed Y.",
						},
					],
				},
				"Release pull request",
			),
		).toBe(
			"## Release pull request: feeds v0.2.0\n\n### Plugin release `plugins/feeds/v0.2.0`\n\n#### Patch Changes\n\n- Fixed Y.\n",
		);
	});

	it("says when there is nothing to release", () => {
		expect(previewMarkdown(null, "Release pull request")).toContain(
			"Nothing to release",
		);
	});
});

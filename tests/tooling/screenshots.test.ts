import { describe, expect, it } from "vitest";
import { checkScreenshots } from "../../tools/screenshots/check.ts";
import { manifest, VIEWPORTS } from "../../tools/screenshots/manifest.ts";
import { pagesOf } from "../../tools/screenshots/run.ts";

describe("checkScreenshots", () => {
	const readme = "![a](docs/screenshots/a.webp) ![b](docs/screenshots/b.webp)";

	it("accepts images that exist and are shown", () => {
		expect(checkScreenshots(["a", "b"], readme, () => true)).toEqual([]);
	});

	it("reports a manifest page without an image and one the README leaves out", () => {
		const problems = checkScreenshots(["a", "c"], readme, (path) =>
			path.endsWith("a.webp"),
		);
		expect(problems).toEqual([
			"docs/screenshots/c.webp is missing: run npm run screenshots -- --page c",
			"The README does not show docs/screenshots/c.webp",
			"The README references docs/screenshots/b.webp, which does not exist",
		]);
	});
});

describe("the screenshot manifest", () => {
	it("has unique ids and a viewport and theme for every page", () => {
		const ids = manifest.map((page) => page.id);
		expect(new Set(ids).size).toBe(ids.length);
		for (const page of manifest) {
			expect(page.id).toMatch(/^[a-z0-9-]+$/);
			expect(VIEWPORTS[page.viewport]).toBeDefined();
			expect(["light", "dark"]).toContain(page.theme);
		}
	});

	it("shows both themes and both viewports", () => {
		expect(new Set(manifest.map((page) => page.theme))).toEqual(
			new Set(["light", "dark"]),
		);
		expect(new Set(manifest.map((page) => page.viewport))).toEqual(
			new Set(["phone", "desktop"]),
		);
	});

	it("builds every path from the demo data", () => {
		const data = {
			today: "2026-12-12",
			typeId: (name: string) => `id-${name}`,
		};
		for (const page of manifest) expect(page.path(data)).toMatch(/^\//);
	});
});

describe("pagesOf", () => {
	it("reads --page ids, repeated or comma separated", () => {
		expect(pagesOf([])).toBeUndefined();
		expect(pagesOf(["--page", "a,b", "--page", "c"])).toEqual(["a", "b", "c"]);
	});
});

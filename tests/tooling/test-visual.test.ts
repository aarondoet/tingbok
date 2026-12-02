import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ciImage, dockerArgs } from "../../scripts/test-visual.ts";
import { GALLERY_EXAMPLES } from "../helpers/gallery.ts";

describe("test-visual", () => {
	it("uses the Playwright image of CI's e2e job", () => {
		const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
		expect(ciImage(workflow)).toMatch(
			/^mcr\.microsoft\.com\/playwright:v[\d.]+-\w+$/,
		);
		expect(() => ciImage("jobs: {}")).toThrow(/No Playwright image/);
	});

	it("starts only the browser server in the image, on the host network", () => {
		const args = dockerArgs(
			"pw:v1",
			"visual-1",
			3901,
			"/repo/node_modules",
			"1000:1000",
		);
		expect(args).toEqual(
			expect.arrayContaining([
				"--rm",
				"--network=host",
				"--name=visual-1",
				"--user=1000:1000",
				"--volume=/repo/node_modules:/visual/node_modules:ro",
			]),
		);
		expect(args.slice(args.indexOf("pw:v1"))).toEqual([
			"pw:v1",
			"node",
			"node_modules/playwright/cli.js",
			"run-server",
			"--port=3901",
			"--host=127.0.0.1",
		]);
	});
});

describe("the visual Playwright project", () => {
	const projects = (env: Record<string, string>) =>
		execFileSync("npx", ["playwright", "test", "--list"], {
			encoding: "utf8",
			env: { ...process.env, CI: "", TINGBOK_VISUAL: "", ...env },
		})
			.split("\n")
			.map((line) => /^\s*\[([\w-]+)\]/.exec(line)?.[1])
			.filter((name) => name !== undefined);

	it("exists only in CI and for npm run test:visual", () => {
		expect(new Set(projects({}))).not.toContain("visual");
		expect(new Set(projects({ TINGBOK_VISUAL: "1" }))).toContain("visual");
		expect(new Set(projects({ CI: "true" }))).toContain("visual");
	});

	it("covers every gallery example, and the other projects leave it out", () => {
		const listed = execFileSync(
			"npx",
			["playwright", "test", "--list", "tests/e2e/visual.test.ts"],
			{ encoding: "utf8", env: { ...process.env, TINGBOK_VISUAL: "1" } },
		);
		expect(listed).not.toMatch(/\[(chromium|firefox|webkit|no-js)\]/);
		const visual = listed
			.split("\n")
			.filter((line) => line.includes("[visual]"));
		// One screenshot per example, plus the check that a style change fails.
		expect(visual).toHaveLength(GALLERY_EXAMPLES.length + 1);
	});
}, 60_000);

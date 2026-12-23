import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GALLERY_EXAMPLES } from "../helpers/gallery.ts";
import {
	browserConnection,
	ciImage,
	dockerArgs,
	usesIsolatedBrowser,
} from "../helpers/isolated-browser.ts";

describe("the isolated test browser", () => {
	it("is used everywhere but in CI, unless the local browser is asked for", () => {
		expect(usesIsolatedBrowser({})).toBe(true);
		expect(usesIsolatedBrowser({ CI: "true" })).toBe(false);
		expect(usesIsolatedBrowser({ TINGBOK_LOCAL_BROWSER: "1" })).toBe(false);
	});

	it("always runs the visual project, whose baselines need the image's fonts", () => {
		const visual = { TINGBOK_VISUAL: "1", TINGBOK_LOCAL_BROWSER: "1" };
		expect(usesIsolatedBrowser(visual)).toBe(true);
		expect(usesIsolatedBrowser({ ...visual, CI: "true" })).toBe(false);
	});

	it("reads the server's address when the browser opens, not when the configuration loads", () => {
		const env: Record<string, string> = {};
		const connection = browserConnection(env);
		env.TINGBOK_BROWSER_WS = "ws://127.0.0.1:1234/";
		expect(connection?.wsEndpoint).toBe("ws://127.0.0.1:1234/");
		expect(connection?.exposeNetwork).toBe("<loopback>");
		expect(browserConnection({ CI: "true" })).toBeUndefined();
	});

	it("uses the Playwright image of CI's e2e job", () => {
		const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
		expect(ciImage(workflow)).toMatch(
			/^mcr\.microsoft\.com\/playwright:v[\d.]+-\w+$/,
		);
		expect(() => ciImage("jobs: {}")).toThrow(/No Playwright image/);
	});

	it("runs on a network of its own, published on this machine only", () => {
		const args = dockerArgs(
			"pw:v1",
			"browser-1",
			"/repo/node_modules",
			"1000:1000",
		);
		expect(args.filter((arg) => arg.startsWith("--network"))).toEqual([]);
		expect(args).toEqual(
			expect.arrayContaining([
				"--rm",
				"--interactive",
				"--publish=127.0.0.1::3901",
				"--name=browser-1",
				"--user=1000:1000",
				"--volume=/repo/node_modules:/tests/node_modules:ro",
			]),
		);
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

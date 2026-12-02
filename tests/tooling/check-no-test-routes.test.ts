import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findTestRouteCode } from "../../scripts/check-no-test-routes.ts";
import { testRoutes } from "../../server/vite-test-routes.ts";

function tree(files: Record<string, string>): string {
	const root = mkdtempSync(join(tmpdir(), "no-test-routes-"));
	for (const [path, content] of Object.entries(files)) {
		mkdirSync(join(root, path, ".."), { recursive: true });
		writeFileSync(join(root, path), content);
	}
	return root;
}

const run = (...args: string[]) =>
	execFileSync("node", ["scripts/check-no-test-routes.ts", ...args], {
		encoding: "utf8",
		stdio: "pipe",
	});

describe("check-no-test-routes", () => {
	it("passes a tree whose only mention is in a source map", () => {
		const root = tree({
			"server/chunks/a.js": "export {}",
			"server/chunks/a.js.map": '{"sourcesContent":["tingbok-test-route"]}',
		});
		expect(findTestRouteCode(root)).toEqual([]);
		expect(run(root)).toContain("No test-only route or seed code");
	});

	it("fails on test-only code", () => {
		const root = tree({ "server/chunks/a.js": 'marker: "tingbok-test-route"' });
		expect(findTestRouteCode(root)).toEqual([
			{
				path: join(root, "server/chunks/a.js"),
				marker: "tingbok-test-route",
				in: "content",
			},
		]);
		expect(() => run(root)).toThrow(/Test-only route or seed code/);
	});

	it("fails on seed code", () => {
		const root = tree({ "server/chunks/b.js": 'lock("tingbok-seed")' });
		expect(findTestRouteCode(root)).toEqual([
			{
				path: join(root, "server/chunks/b.js"),
				marker: "tingbok-seed",
				in: "content",
			},
		]);
	});

	it("needs a directory", () => {
		expect(() => run()).toThrow(/Usage/);
	});
});

describe("the test-routes Vite plugin", () => {
	const define = (command: "serve" | "build", env: Record<string, string>) => {
		const config = testRoutes(env).config as (
			c: object,
			e: { command: string },
		) => { define: Record<string, string> };
		return config({}, { command }).define.__TEST_ROUTES__;
	};

	it("enables test routes in development and in e2e builds only", () => {
		expect(define("serve", {})).toBe("true");
		expect(define("build", { TINGBOK_TEST_ROUTES: "1" })).toBe("true");
		expect(define("build", {})).toBe("false");
		expect(define("build", { TINGBOK_TEST_ROUTES: "true" })).toBe("false");
	});
});

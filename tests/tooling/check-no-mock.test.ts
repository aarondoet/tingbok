import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findMockCode } from "../../scripts/check-no-mock.ts";

function tree(files: Record<string, string>): string {
	const root = mkdtempSync(join(tmpdir(), "no-mock-"));
	for (const [path, content] of Object.entries(files)) {
		mkdirSync(join(root, path, ".."), { recursive: true });
		writeFileSync(join(root, path), content);
	}
	return root;
}

const run = (...args: string[]) =>
	execFileSync("node", ["scripts/check-no-mock.ts", ...args], {
		encoding: "utf8",
		stdio: "pipe",
	});

describe("check-no-mock", () => {
	it("passes a tree without mock code", () => {
		const root = tree({ "server.js": "export {}", "client/app.js": "x" });
		expect(findMockCode(root)).toEqual([]);
		expect(run(root)).toContain("No mock code");
	});

	it("finds markers in contents and names, without following symlinks", () => {
		const root = tree({
			"chunks/a.js": 'const t = "Mock identity provider, development only";',
			"node_modules/@tingbok/mock-oidc/index.js": "// mock-oidc",
			"env.js": "process.env.MOCK_OIDC_PORT",
		});
		symlinkSync("/nonexistent", join(root, "node_modules", "mock-oidc-link"));
		const found = findMockCode(root).map(({ path, marker, in: where }) => [
			path.slice(root.length + 1),
			marker,
			where,
		]);
		expect(found).toEqual(
			expect.arrayContaining([
				["chunks/a.js", "Mock identity provider", "content"],
				["node_modules/@tingbok/mock-oidc", "mock-oidc", "name"],
				["node_modules/@tingbok/mock-oidc/index.js", "mock-oidc", "content"],
				["env.js", "MOCK_OIDC", "content"],
				["node_modules/mock-oidc-link", "mock-oidc", "name"],
			]),
		);
	});

	it("skips the contents of the root manifests, but not of nested ones", () => {
		const root = tree({
			"package.json":
				'{ "scripts": { "mock-oidc": "node tools/mock-oidc/src/cli.ts" } }',
			"package-lock.json": '{ "packages": { "tools/mock-oidc": {} } }',
			"node_modules/x/package.json": '{ "name": "mock-oidc" }',
		});
		expect(
			findMockCode(root).map(({ path }) => path.slice(root.length + 1)),
		).toEqual(["node_modules/x/package.json"]);
	});

	it("exits non-zero and names each finding", () => {
		const root = tree({ "a.js": "mock-oidc" });
		expect(() => run(root)).toThrow(
			/Mock code in a production artefact: .*a\.js/,
		);
	});

	it("needs at least one directory", () => {
		expect(() => run()).toThrow(/Usage/);
	});
});

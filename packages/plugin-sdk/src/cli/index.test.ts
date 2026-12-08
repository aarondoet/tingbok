import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "./index.ts";

function run(argv: string[], cwd: string) {
	const out: string[] = [];
	const err: string[] = [];
	const code = main(argv, {
		cwd,
		out: (l) => out.push(l),
		err: (l) => err.push(l),
	});
	return { code, out, err };
}

describe("tingbok-plugin", () => {
	it("generates the i18n files of the plugin in the given folder", () => {
		const dir = mkdtempSync(join(tmpdir(), "cli-"));
		writeFileSync(
			join(dir, "package.json"),
			JSON.stringify({
				tingbokPlugin: { id: "fixture:cli", manifest: "./manifest.ts" },
			}),
		);
		writeFileSync(join(dir, "manifest.ts"), "");
		mkdirSync(join(dir, "messages"));
		writeFileSync(join(dir, "messages/en.json"), '{ "title": "T" }');
		expect(run(["i18n", dir], "/")).toEqual({
			code: 0,
			out: ["tingbok-plugin i18n: 1 messages for fixture:cli"],
			err: [],
		});
		expect(readFileSync(join(dir, "i18n.gen.js"), "utf8")).toContain(
			"plugin_fixture_cli_title",
		);
	});

	it("uses the working directory when no folder is given", () => {
		const dir = mkdtempSync(join(tmpdir(), "cli-"));
		writeFileSync(
			join(dir, "package.json"),
			JSON.stringify({
				tingbokPlugin: { id: "fixture:cwd", manifest: "./manifest.ts" },
			}),
		);
		writeFileSync(join(dir, "manifest.ts"), "");
		expect(run(["i18n"], dir).code).toBe(0);
	});

	it("prints usage for an unknown command or extra arguments", () => {
		expect(run([], "/")).toEqual({
			code: 2,
			out: [],
			err: [
				[
					"usage: tingbok-plugin i18n [dir]",
					"       tingbok-plugin new <namespace>:<name>",
					"       tingbok-plugin check [dir] [--host <path>]",
				].join("\n"),
			],
		});
		expect(run(["i18n", "a", "b"], "/").code).toBe(2);
	});

	it("reports a failure with exit code 1", () => {
		const dir = mkdtempSync(join(tmpdir(), "cli-"));
		writeFileSync(join(dir, "package.json"), "{}");
		const result = run(["i18n", dir], "/");
		expect(result.code).toBe(1);
		expect(result.err[0]).toMatch(
			/^tingbok-plugin: .*has no tingbokPlugin field$/,
		);
	});
});

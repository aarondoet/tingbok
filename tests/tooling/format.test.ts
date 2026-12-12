import { readFile } from "node:fs/promises";
import * as prettier from "prettier";
import { describe, expect, it } from "vitest";

async function isFormatted(filepath: string, source: string): Promise<boolean> {
	const options = await prettier.resolveConfig(filepath);
	return prettier.check(source, { ...options, filepath });
}

async function isIgnored(filepath: string): Promise<boolean> {
	const info = await prettier.getFileInfo(filepath, {
		ignorePath: [".prettierignore", ".gitignore"],
	});
	return info.ignored;
}

describe("code style", () => {
	it("accepts tabs and double quotes", async () => {
		expect(
			await isFormatted(
				"src/lib/a.ts",
				'export function f() {\n\treturn "x";\n}\n',
			),
		).toBe(true);
	});

	it("rejects space indentation", async () => {
		expect(
			await isFormatted(
				"src/lib/a.ts",
				'export function f() {\n  return "x";\n}\n',
			),
		).toBe(false);
	});

	it("rejects single quotes", async () => {
		expect(
			await isFormatted(
				"src/lib/a.ts",
				"export function f() {\n\treturn 'x';\n}\n",
			),
		).toBe(false);
	});

	it("formats Svelte with tabs", async () => {
		expect(
			await isFormatted("src/A.svelte", "<div>\n  <p>{x}</p>\n</div>\n"),
		).toBe(false);
		expect(
			await isFormatted("src/A.svelte", "<div>\n\t<p>{x}</p>\n</div>\n"),
		).toBe(true);
	});

	it("keeps two-space indentation in YAML", async () => {
		expect(await isFormatted("a.yml", "a:\n  b: 1\n")).toBe(true);
		expect(await isFormatted("a.yml", "a:\n    b: 1\n")).toBe(false);
	});
});

/** Generated paths and build outputs: never formatted (and never hand-edited). */
const GENERATED = [
	"src/lib/i18n/generated/en.ts",
	"tests/fixtures/i18n/generated/m/plain.js",
	"src/plugins/builtin/todos/i18n.gen.ts",
	"drizzle/20261202000000_init/snapshot.json",
	"drizzle/20261202000000_init/migration.sql",
	"CHANGELOG.md",
	"package-lock.json",
	".svelte-kit/output/x.js",
	"src/plugins/builtin/people/api.snapshot.json",
	"build/index.js",
	"coverage/index.html",
	".vitest/attachments/x.png",
];

describe(".prettierignore", () => {
	it.each(GENERATED)("ignores %s", async (filepath) => {
		expect(await isIgnored(filepath)).toBe(true);
	});

	it.each([
		"src/lib/a.ts",
		"src/routes/+page.svelte",
		"eslint.config.ts",
		".github/workflows/ci.yml",
	])("formats %s", async (filepath) => {
		expect(await isIgnored(filepath)).toBe(false);
	});

	it("lists nothing but generated paths, build outputs and Markdown", async () => {
		const entries = (await readFile(".prettierignore", "utf8"))
			.split("\n")
			.map((line) => line.trim())
			.filter((line) => line !== "" && !line.startsWith("#"));
		expect(entries).toEqual([
			"src/lib/i18n/generated/",
			"tests/fixtures/i18n/generated/",
			"**/i18n.gen.*",
			"drizzle/**/snapshot.json",
			"**/api.snapshot.json",
			"drizzle/**/*.sql",
			"CHANGELOG.md",
			"package-lock.json",
			"*.md",
			".svelte-kit/",
			"build/",
			"dist/",
			"coverage/",
			"test-results/",
			"playwright-report/",
			".vitest/",
			".vitest-reports/",
		]);
	});
});

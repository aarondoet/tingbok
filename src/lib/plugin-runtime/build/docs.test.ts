import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pluginDocFiles } from "./docs.ts";

function folder(files: readonly string[]): string {
	const dir = mkdtempSync(join(tmpdir(), "plugin-docs-"));
	for (const file of files) {
		mkdirSync(join(dir, file, ".."), { recursive: true });
		writeFileSync(join(dir, file), "");
	}
	return dir;
}

describe("pluginDocFiles", () => {
	it("lists the Markdown pages of every language, in order", () => {
		const dir = folder([
			"guide/en/rates.md",
			"guide/en/budget.md",
			"guide/en/picture.png",
			"guide/de/budget.md",
			"guide/README.md",
		]);
		expect(pluginDocFiles(dir, { dir: "guide" })).toEqual([
			{
				locale: "de",
				page: "budget",
				file: join(dir, "guide/de/budget.md"),
			},
			{
				locale: "en",
				page: "budget",
				file: join(dir, "guide/en/budget.md"),
			},
			{ locale: "en", page: "rates", file: join(dir, "guide/en/rates.md") },
		]);
	});

	it("is empty when the plugin declares no guide, or its folder does not exist", () => {
		const dir = folder(["docs/en/budget.md"]);
		expect(pluginDocFiles(dir, undefined)).toEqual([]);
		expect(pluginDocFiles(dir, { dir: "missing" })).toEqual([]);
	});
});

import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "vite";
import { expect, it } from "vitest";

it("a page's bundle contains only the messages it uses", async () => {
	const outDir = mkdtempSync(join(tmpdir(), "i18n-bundle-"));
	await build({
		configFile: false,
		logLevel: "silent",
		build: {
			outDir,
			minify: false,
			lib: {
				entry: "tests/fixtures/i18n/bundle/page.ts",
				formats: ["es"],
				fileName: "page",
			},
		},
	});
	const code = readdirSync(outDir)
		.map((file) => readFileSync(join(outDir, file), "utf8"))
		.join("\n");
	expect(code).toContain("Hello ");
	expect(code).toContain("Hallo ");
	for (const unused of [
		"Startseite",
		"Only in English",
		"documentation",
		"Einträge",
	]) {
		expect(code).not.toContain(unused);
	}
}, 60_000);

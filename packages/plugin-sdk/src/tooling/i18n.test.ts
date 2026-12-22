import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	ownMessageKeys,
	pluginI18nFiles,
	pluginMessagePrefix,
	writePluginI18n,
} from "./i18n.ts";

const scratch = () => mkdtempSync(join(tmpdir(), "plugin-i18n-"));

/** A plugin folder with a package.json naming `id` and the given messages/<locale>.json texts. */
function plugin(id: string, messages: Record<string, string>) {
	const dir = scratch();
	writeFileSync(
		join(dir, "package.json"),
		JSON.stringify({ tingbokPlugin: { id, manifest: "./manifest.ts" } }),
	);
	writeFileSync(join(dir, "manifest.ts"), "");
	mkdirSync(join(dir, "messages"));
	for (const [locale, text] of Object.entries(messages)) {
		writeFileSync(join(dir, "messages", `${locale}.json`), text);
	}
	return dir;
}

describe("pluginMessagePrefix", () => {
	it("is plugin_<ns>_<name>_ with hyphens as underscores", () => {
		expect(pluginMessagePrefix("builtin:todos")).toBe("plugin_builtin_todos_");
		expect(pluginMessagePrefix("my-org:budget-report")).toBe(
			"plugin_my_org_budget_report_",
		);
	});
});

describe("ownMessageKeys", () => {
	it("collects the keys of every locale file, sorted and unique", () => {
		const dir = plugin("a:b", {
			en: '{ "title": "T", "body": "B" }',
			de: '{ "title": "T2" }',
		});
		writeFileSync(join(dir, "messages", "notes.txt"), "ignored");
		expect(ownMessageKeys(dir)).toEqual(["body", "title"]);
	});

	it("also collects the keys of the files in locale folders", () => {
		const dir = plugin("a:b", { en: '{ "title": "T" }' });
		mkdirSync(join(dir, "messages", "de", "admin"), { recursive: true });
		writeFileSync(join(dir, "messages", "de", "a.json"), '{ "body": "B" }');
		writeFileSync(
			join(dir, "messages", "de", "admin", "b.json"),
			'{ "admin_title": "A" }',
		);
		expect(ownMessageKeys(dir)).toEqual(["admin_title", "body", "title"]);
	});

	it("has no keys without a messages folder", () => {
		expect(ownMessageKeys(scratch())).toEqual([]);
	});

	it("rejects a catalogue that is not a JSON object", () => {
		const dir = plugin("a:b", { en: "[1]" });
		expect(() => ownMessageKeys(dir)).toThrow(/must be a JSON object/);
		const nul = plugin("a:b", { en: "null" });
		expect(() => ownMessageKeys(nul)).toThrow(/must be a JSON object/);
	});
});

describe("pluginI18nFiles", () => {
	it("imports each prefixed message and exposes it under its short name", () => {
		const files = pluginI18nFiles("fixture:sample", ["title", "default"]);
		const js = files.get("i18n.gen.js")!;
		expect(js).toContain(
			'import __m0 from "virtual:i18n/m/plugin_fixture_sample_title";',
		);
		expect(js).toContain(
			'import __m1 from "virtual:i18n/m/plugin_fixture_sample_default";',
		);
		expect(js).toContain(
			"export const m = {\n\ttitle: __m0,\n\tdefault: __m1,\n};",
		);
		const types = files.get("i18n.gen.d.ts")!;
		expect(types).toContain("import type __m0 from");
		expect(types).toContain("readonly title: typeof __m0;");
	});

	it("exports an empty namespace without keys", () => {
		const files = pluginI18nFiles("fixture:sample", []);
		expect(files.get("i18n.gen.js")).toContain("export const m = {\n};");
		expect(files.get("i18n.gen.d.ts")).toContain(
			"export declare const m: {\n};",
		);
	});
});

describe("writePluginI18n", () => {
	it("writes the generated files and reports the id and keys", () => {
		const dir = plugin("fixture:sample", { en: '{ "title": "T" }' });
		expect(writePluginI18n(dir)).toEqual({
			id: "fixture:sample",
			keys: ["title"],
		});
		expect(readFileSync(join(dir, "i18n.gen.js"), "utf8")).toContain(
			"plugin_fixture_sample_title",
		);
	});

	it("leaves files alone when their content did not change", () => {
		const dir = plugin("fixture:sample", { en: '{ "title": "T" }' });
		writePluginI18n(dir);
		const before = readFileSync(join(dir, "i18n.gen.js"), "utf8");
		writePluginI18n(dir);
		expect(readFileSync(join(dir, "i18n.gen.js"), "utf8")).toBe(before);
	});
});

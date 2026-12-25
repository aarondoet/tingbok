import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkCatalogues, referencedKeys } from "../../scripts/i18n-check.ts";

function project(files: Record<string, string>): string {
	const root = mkdtempSync(join(tmpdir(), "i18n-check-"));
	for (const [path, content] of Object.entries(files)) {
		mkdirSync(join(root, path, ".."), { recursive: true });
		writeFileSync(join(root, path), content);
	}
	return root;
}

const USES =
	'import { m } from "#lib/i18n/generated/messages.js";\nm.hello();\n';

describe("referencedKeys", () => {
	it("finds m.<key> in modules importing the messages, and virtual:i18n/m/<key>", () => {
		expect(referencedKeys(USES)).toEqual(new Set(["hello"]));
		expect(referencedKeys("const m = {}; m.hello();")).toEqual(new Set());
		expect(
			referencedKeys(
				'if (id.endsWith("i18n/generated/messages.js")) m.local();',
			),
		).toEqual(new Set());
		expect(
			referencedKeys('import close from "virtual:i18n/m/ui_close";'),
		).toEqual(new Set(["ui_close"]));
	});
});

describe("checkCatalogues", () => {
	it("passes complete, valid catalogues and lists unused keys", () => {
		const root = project({
			"messages/en.json": '{ "hello": "Hello", "spare": "Spare" }',
			"messages/de.json": '{ "hello": "Hallo", "spare": "Übrig" }',
			"src/routes/+page.svelte": `<script>${USES}</script>`,
			"src/lib/i18n/generated/messages.js": "m.ghost",
		});
		expect(checkCatalogues(root)).toEqual({ errors: [], unused: ["spare"] });
	});

	it("fails on unbalanced markup", () => {
		const root = project({
			"messages/en.json": '{ "cta": "Read {#link}the docs" }',
			"messages/de.json": '{ "cta": "Lies {#link}die Doku{/link}" }',
		});
		expect(checkCatalogues(root).errors).toEqual([
			"error: messages/en.json:1 cta: unbalanced markup: {#link} is never closed",
			"error: cta is missing in en",
		]);
	});

	it("fails on a missing German message, a syntax error and an unknown key", () => {
		const root = project({
			"messages/en.json": '{ "hello": "Hello", "only": "Only", "bad": "{$x" }',
			"messages/de.json": '{ "hello": "Hallo" }',
			"src/lib/a.ts": `${USES}m.gone();\n`,
		});
		expect(checkCatalogues(root).errors).toEqual([
			"error: messages/en.json:1 bad: syntax error (missing-syntax) at position 3 of the message",
			"error: only is missing in de",
			"error: src/lib/a.ts uses the message gone, which does not exist",
		]);
	});

	it("requires built-in plugins to be complete in German, third-party plugins in one locale", () => {
		const plugin = (id: string) => ({
			[`plugins/${id.replace(":", "-")}/package.json`]: JSON.stringify({
				tingbokPlugin: { id, manifest: "./manifest.ts" },
			}),
			[`plugins/${id.replace(":", "-")}/manifest.ts`]: "",
			[`plugins/${id.replace(":", "-")}/messages/en.json`]: '{ "title": "T" }',
		});
		const root = project({
			"messages/en.json": '{ "hello": "Hello" }',
			"messages/de.json": '{ "hello": "Hallo" }',
			...plugin("builtin:notes"),
			...plugin("acme:budget"),
		});
		expect(
			checkCatalogues(root, undefined, [
				"plugins/builtin-notes",
				"plugins/acme-budget",
			]).errors,
		).toEqual(["error: plugin_builtin_notes_title is missing in de"]);
	});

	it("requires the plugins named as complete to be in German, whatever their namespace", () => {
		const root = project({
			"plugins/feeds/package.json": JSON.stringify({
				tingbokPlugin: { id: "tingbok:feeds", manifest: "./manifest.ts" },
			}),
			"plugins/feeds/manifest.ts": "",
			"plugins/feeds/messages/en.json": '{ "title": "T" }',
		});
		expect(
			checkCatalogues(root, undefined, [], ["plugins/feeds"]).errors,
		).toEqual(["error: plugin_tingbok_feeds_title is missing in de"]);
	});

	it("passes on this repository", () => {
		const output = execFileSync("node", ["scripts/i18n-check.ts"], {
			encoding: "utf8",
		});
		expect(output).toContain("complete and valid");
	});
});

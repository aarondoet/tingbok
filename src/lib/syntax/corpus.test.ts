/*
 * The fixture corpus of the document format (`tests/fixtures/protocols/`): realistic protocols,
 * pathological ones and non-canonical spellings. The corpus holds the reference behaviour of the
 * parser, the serialiser and the lint engine, checked on every file:
 *
 * - `realistic/` and `pathological/` are canonical: serialising the parse returns the file exactly;
 * - `variants/` are not canonical (the test asserts it): one serialisation reaches a fixed point, and
 *   the lint diagnostics do not change;
 * - every file lints to exactly the rules listed for it in `expected.json` (none when unlisted);
 * - the split path (`parseBlocks`, `combine`) gives the same diagnostics and the same text as the
 *   full parse.
 *
 * The contributions below are test-only, like the golden tests of the shorthand expander: the
 * built-in todo, motion and meeting plugins come in later phases.
 */
import type { SyntaxContribution } from "@tingbok/plugin-sdk";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Root } from "mdast";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { combine, toRoot } from "./combine.ts";
import type { MeetingTypeDefinition, PluginClaim } from "./frontmatter.ts";
import {
	DETECTED_CORE_RULES,
	type LintContext,
	type LintOptions,
	lintCombined,
	lintRoot,
} from "./lint.ts";
import { parse, parseBlocks } from "./parse.ts";
import { createSyntaxRegistry, type Registration } from "./registry.ts";
import { serialize } from "./serialize.ts";

const motion: SyntaxContribution = {
	lang: "motion",
	bare: "markdown",
	body: "markdown",
	schema: v.object({
		status: v.optional(v.picklist(["open", "accepted", "rejected"])),
		votes: v.optional(v.string()),
		tags: v.optional(v.array(v.string())),
	}),
};

/** A block type without a body: a body under it is `core/body-not-allowed`. */
const result: SyntaxContribution = {
	lang: "result",
	bare: "markdown",
	body: "none",
	schema: v.object({ votes: v.optional(v.string()) }),
};

/** A raw-text block whose lint hook throws: `core/lint-crashed`. */
const raw: SyntaxContribution = {
	lang: "raw",
	bare: "text",
	body: "text",
	schema: v.object({}),
	lintBody: () => {
		throw new Error("boom");
	},
};

const registrations: Registration[] = [
	{ pluginId: "test:motions", contribution: motion },
	{ pluginId: "test:results", contribution: result },
	{ pluginId: "test:raw", contribution: raw },
];

const registry = createSyntaxRegistry(registrations);

const meetingType: MeetingTypeDefinition = {
	short: "BM",
	fields: [
		{
			key: "location",
			label: { en: "Location" },
			kind: "text",
			required: false,
		},
		{ key: "chair", label: { en: "Chair" }, kind: "person", required: true },
	],
};

const claims: PluginClaim[] = [
	{
		pluginId: "test:attendance",
		keys: { attendees: v.optional(v.array(v.string())) },
	},
];

const context: LintContext = {
	locale: "en",
	timeZone: "UTC",
	// `anna` is archived and `ben` is unknown: the mentions in the wiki-links file cover both mention rules.
	directory: [{ name: "anna", archived: true }],
	attendees: [],
	earlierOccurrences: [],
	// The protocols of the realistic folder embed these two pictures; `plan.png` is deliberately not one.
	attachments: [
		{ name: "heating-plan.png", access: "public", mime: "image/png" },
		{ name: "routes.png", access: "public", mime: "image/png" },
	],
};

const options: LintOptions = { registry, context, meetingType, claims };

const CORPUS = fileURLToPath(
	new URL("../../../tests/fixtures/protocols/", import.meta.url),
);

const FOLDERS = ["realistic", "pathological", "variants"] as const;

/** Every corpus file, as its path relative to the corpus folder, in sorted order. */
function listCorpus(): string[] {
	return FOLDERS.flatMap((folder) =>
		readdirSync(`${CORPUS}${folder}`)
			.filter((name) => name.endsWith(".md"))
			.sort()
			.map((name) => `${folder}/${name}`),
	);
}

const expected = JSON.parse(
	readFileSync(`${CORPUS}expected.json`, "utf8"),
) as Record<string, string[]>;

const files = listCorpus().map((path) => ({
	path,
	text: readFileSync(`${CORPUS}${path}`, "utf8"),
}));

/** The rule IDs a text lints to, in the engine's order. */
function ruleIds(
	text: string,
	parsed: Root = parse(text, registry.parseOptions),
) {
	return lintRoot(parsed, text, options).map((d) => d.ruleId);
}

describe("the fixture corpus", () => {
	it("has at least forty protocols in its three folders", () => {
		expect(files.length).toBeGreaterThanOrEqual(40);
		for (const folder of FOLDERS) {
			expect(files.some((file) => file.path.startsWith(`${folder}/`))).toBe(
				true,
			);
		}
	});

	it("lists only files that exist, and every listed file has a folder", () => {
		const present = new Set(files.map((file) => file.path));
		for (const path of Object.keys(expected)) {
			expect(present.has(path), path).toBe(true);
		}
	});

	it("covers every core rule the engine detects", () => {
		const covered = new Set(Object.values(expected).flat());
		for (const rule of DETECTED_CORE_RULES) {
			expect(covered.has(rule), rule).toBe(true);
		}
	});

	it("keeps the realistic protocols free of diagnostics", () => {
		for (const { path } of files.filter((f) =>
			f.path.startsWith("realistic/"),
		)) {
			expect(expected[path], path).toBeUndefined();
		}
	});

	describe.each(files.filter((file) => !file.path.startsWith("variants/")))(
		"canonical $path",
		({ path, text }) => {
			const tree = parse(text, registry.parseOptions);

			it("round-trips byte for byte", () => {
				expect(serialize(tree, registry)).toBe(text);
			});

			it("lints to exactly the listed rules", () => {
				expect(ruleIds(text, tree).sort()).toEqual(
					[...(expected[path] ?? [])].sort(),
				);
			});

			it("gives the same diagnostics and text on the split path", () => {
				const split = combine(parseBlocks(text, registry.parseOptions));
				expect(lintCombined(split, options)).toEqual(
					lintRoot(tree, text, options),
				);
				expect(serialize(toRoot(split), registry)).toBe(
					serialize(tree, registry),
				);
			});
		},
	);

	describe.each(files.filter((file) => file.path.startsWith("variants/")))(
		"non-canonical $path",
		({ path, text }) => {
			const once = serialize(parse(text, registry.parseOptions), registry);

			it("is not canonical as written", () => {
				expect(once).not.toBe(text);
			});

			it("reaches a fixed point after one serialisation", () => {
				const twice = serialize(parse(once, registry.parseOptions), registry);
				expect(twice).toBe(once);
			});

			it("keeps its diagnostics through the serialisation", () => {
				expect(ruleIds(once).sort()).toEqual(ruleIds(text).sort());
			});

			it("lints to exactly the listed rules", () => {
				expect(ruleIds(text).sort()).toEqual(
					[...(expected[path] ?? [])].sort(),
				);
			});
		},
	);
});

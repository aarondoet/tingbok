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
import { Temporal } from "#lib/time/temporal.ts";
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
		votes: v.optional(v.union([v.string(), v.looseObject({})])),
		category: v.optional(v.string()),
		proposers: v.optional(v.array(v.string())),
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

/** The owner of task lines, so the item rules run; its IDs are `Z-<n>`. */
const todo: SyntaxContribution = {
	lang: "chore",
	bare: "markdown",
	body: "markdown",
	schema: v.looseObject({
		id: v.optional(v.string()),
		status: v.optional(v.string()),
		due: v.optional(v.string()),
		since: v.optional(v.string()),
		waiting: v.optional(v.string()),
		assignees: v.optional(v.array(v.string())),
		remind: v.optional(v.string()),
		tags: v.optional(v.array(v.string())),
	}),
	identity: { namespace: "Z", taskLines: true, assign: async () => undefined },
};

const registrations: Registration[] = [
	{ pluginId: "test:todos", contribution: todo },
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
	earlierOccurrences: [
		{
			id: "Z-1",
			protocolId: "earlier",
			status: "resolved",
			body: "Order new chairs for the office",
		},
	],
	knownNamespaces: ["Z"],
	// A protocol of the same type dated like `pathological/date-ambiguous.md`.
	sameDate: [{ protocolId: "earlier", date: "2031-02-03 09:15" }],
	data: {
		"test:motions": {
			categories: [
				{
					key: "count",
					majorityPlaceholder: true,
					present: true,
					members: false,
				},
			],
			type: { majorityPlaceholder: true, proposerGroup: false },
			available: { present: false, members: false },
			people: [
				{ handle: "carla", name: "Carla", kind: "member" },
				{ handle: "gus", name: "Gus", kind: "guest" },
			],
			inheritedCategories: {},
		},
	},

	now: Temporal.Instant.from("2026-12-09T10:00:00Z"),
	// The protocols of the realistic folder embed these two pictures; `plan.png` is deliberately not one.
	attachments: [
		{ name: "heating-plan.png", access: "public", mime: "image/png" },
		{ name: "routes.png", access: "public", mime: "image/png" },
	],
};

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

const options: LintOptions = { registry, context, meetingType, claims };

/**
 * The pathological files run without a people directory, so their assignees are reported, except the one about
 * mentions, which needs one. The realistic files and the variants have one that holds all their assignees.
 */
const withoutPeople: LintOptions = {
	...options,
	context: { ...context, directory: undefined },
};
const withPeople: LintOptions = {
	...options,
	context: { ...context, directory: assigneeDirectory() },
};

function optionsFor(path: string): LintOptions {
	if (path === "pathological/wiki-links-and-mentions.md") return options;
	return path.startsWith("pathological/") ? withoutPeople : withPeople;
}

/** Every handle that a task line of the corpus assigns. */
function assigneeDirectory(): { name: string }[] {
	const names = listCorpus().flatMap((path) =>
		[
			...readFileSync(`${CORPUS}${path}`, "utf8").matchAll(
				/assignees=([\w,-]+)/g,
			),
		].flatMap((match) => match[1]!.split(",")),
	);
	return [...new Set(names)].map((name) => ({ name }));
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
	path: string,
	parsed: Root = parse(text, registry.parseOptions),
) {
	return lintRoot(parsed, text, optionsFor(path)).map((d) => d.ruleId);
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
				expect(ruleIds(text, path, tree).sort()).toEqual(
					[...(expected[path] ?? [])].sort(),
				);
			});

			it("gives the same diagnostics and text on the split path", () => {
				const split = combine(parseBlocks(text, registry.parseOptions));
				expect(lintCombined(split, optionsFor(path))).toEqual(
					lintRoot(tree, text, optionsFor(path)),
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
				expect(ruleIds(once, path).sort()).toEqual(ruleIds(text, path).sort());
			});

			it("lints to exactly the listed rules", () => {
				expect(ruleIds(text, path).sort()).toEqual(
					[...(expected[path] ?? [])].sort(),
				);
			});
		},
	);
});

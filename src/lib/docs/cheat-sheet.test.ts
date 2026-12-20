/*
 * The cheat sheet describes every block type of core and of the built-in plugins: this test fails when one has no
 * documentation, or when its example or shorthand is wrong. It is part of `npm run docs:completeness-check`.
 */
import { docs as pluginFiles } from "virtual:plugins/docs";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { builtInIds, bundled } from "#lib/plugin-runtime/bundled.ts";
import { registrationsOf } from "#lib/plugin-runtime/registrations.ts";
import { expand } from "#lib/syntax/expand.ts";
import { lintRoot } from "#lib/syntax/lint.ts";
import { parse } from "#lib/syntax/parse.ts";
import {
	createSyntaxRegistry,
	type SyntaxRegistry,
} from "#lib/syntax/registry.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { blockTypes, docsOf } from "./generated.ts";

const registry = createSyntaxRegistry(registrationsOf(builtInIds(), bundled));
const context = {
	locale: "en",
	timeZone: "Europe/Berlin",
	now: Temporal.Instant.from("2027-01-15T09:00:00Z"),
};

/** The block types the cheat sheet cannot describe. */
const undocumented = (of: SyntaxRegistry) =>
	blockTypes(of)
		.filter((block) => docsOf(block) === undefined)
		.map(({ contribution }) => contribution.lang);

const documented = blockTypes(registry).map((block) => ({
	lang: block.contribution.lang!,
	docs: docsOf(block),
}));

describe("the cheat sheet", () => {
	it("describes every block type of core and the built-in plugins", () => {
		expect(documented.map(({ lang }) => lang)).toEqual(
			expect.arrayContaining(["internal", "motion", "todo", "meeting"]),
		);
		expect(
			undocumented(registry),
			"add `docs` to the block type's syntax contribution",
		).toEqual([]);
	});

	it("notices a block type without documentation", () => {
		expect(
			undocumented(
				createSyntaxRegistry([
					{
						pluginId: "builtin:new",
						contribution: { lang: "new", schema: v.object({}) },
					},
				]),
			),
		).toEqual(["new"]);
	});

	it.each(documented)("has a valid example of $lang", ({ lang, docs }) => {
		const text = `---\ndate: 2027-01-15\n---\n\n${docs!.example}\n`;
		const tree = parse(text, registry.parseOptions);
		expect(tree.children.slice(1)).toEqual([
			expect.objectContaining({ type: "block", lang }),
		]);
		const problems = lintRoot(tree, text, {
			registry,
			context: {
				...context,
				directory: [],
				attendees: [],
				earlierOccurrences: [],
				attachments: [],
			},
		}).filter(({ level }) => level === "error" || level === "critical");
		expect(problems).toEqual([]);
	});

	it.each(documented.filter(({ docs }) => docs?.shorthand !== undefined))(
		"has a shorthand of $lang that expands without a warning",
		({ docs }) => {
			expect(expand(docs!.shorthand!, registry, context)).toMatchObject({
				ok: true,
				warnings: [],
			});
		},
	);
});

describe("the guides", () => {
	it("of every built-in plugin are in the build, in English and German", () => {
		for (const id of builtInIds()) {
			const locales = pluginFiles
				.filter(({ plugin }) => plugin === id)
				.map(({ locale }) => locale);
			expect(new Set(locales), id).toEqual(new Set(["de", "en"]));
		}
	});
});

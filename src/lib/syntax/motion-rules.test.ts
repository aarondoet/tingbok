import {
	attendeesOf,
	matchPerson,
	type MotionLintData,
} from "@tingbok/plugin-sdk";
import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { lintRoot as lint } from "./lint.ts";
import { parse } from "./parse.ts";
import { createSyntaxRegistry } from "./registry.ts";

const registry = createSyntaxRegistry([
	{
		pluginId: "builtin:motions",
		contribution: {
			lang: "motion",
			aliases: ["decision"],
			bare: "markdown",
			body: "markdown",
			schema: v.looseObject({}),
		},
	},
	{
		pluginId: "test:other",
		contribution: {
			lang: "other",
			bare: "markdown",
			body: "markdown",
			schema: v.looseObject({}),
		},
	},
]);

const people: NonNullable<MotionLintData["people"]> = [
	{ handle: "anna", name: "Anna Lee", kind: "member" },
	{ handle: "ben", name: "Ben", kind: "member", archived: true },
	{ name: "Gus Guest", kind: "guest" },
	{ name: "Twin", kind: "member" },
	{ name: "Twin", kind: "contact" },
];

const data = (over: Partial<MotionLintData> = {}): MotionLintData => ({
	categories: [
		{
			key: "simple",
			majorityPlaceholder: true,
			present: false,
			members: false,
		},
		{
			key: "strict",
			majorityPlaceholder: false,
			present: false,
			members: false,
		},
		{ key: "all", majorityPlaceholder: true, present: true, members: true },
	],
	type: { majorityPlaceholder: true, proposerGroup: false },
	available: { present: true, members: true },
	people,
	inheritedCategories: {},
	...over,
});

function rules(
	block: string,
	motions: MotionLintData | null = data(),
	attendees = "",
	lang = "motion",
): string[] {
	const text = [
		`---\ndate: 2026-03-02\n${attendees}---`,
		`\`\`\`${lang}\n---\n${block}\n---\nShed\n\`\`\``,
	].join("\n\n");
	return lint(parse(text, registry.parseOptions), text, {
		registry,
		context: {
			locale: "en",
			timeZone: "UTC",
			directory: [],
			attendees: [],
			earlierOccurrences: [],
			attachments: [],
			...(motions === null ? {} : { data: { "builtin:motions": motions } }),
		},
	})
		.map((diagnostic) => diagnostic.ruleId.replace("core/", ""))
		.sort();
}

const ALLOWED = "majority-placeholder-not-allowed";

describe("a motion block without readable fields", () => {
	it("is judged as one with no fields when it has no front matter", () => {
		const text = "```motion\nShed\n```\n";
		expect(() =>
			lint(parse(text, registry.parseOptions), text, {
				registry,
				context: {
					locale: "en",
					timeZone: "UTC",
					directory: [],
					attendees: [],
					earlierOccurrences: [],
					attachments: [],
					data: { "builtin:motions": data() },
				},
			}),
		).not.toThrow();
	});

	it.each(["votes: [", ""])("is left to the other rules (%j)", (block) => {
		expect(
			rules(block).filter((rule) => /vote|propos|categor|majority/.test(rule)),
		).toEqual([]);
	});
});

describe("the data of the rules", () => {
	const block = "category: gone";

	it("comes from the plugin that owns the motion block, whichever that is", () => {
		const text = `## One\n\n\`\`\`motion\n---\n${block}\n---\nShed\n\`\`\`\n`;
		const other = createSyntaxRegistry([
			{
				pluginId: "acme:motions",
				contribution: {
					lang: "motion",
					bare: "markdown",
					body: "markdown",
					schema: v.looseObject({}),
				},
			},
		]);
		const found = (given: Record<string, unknown>) =>
			lint(parse(text, other.parseOptions), text, {
				registry: other,
				context: {
					locale: "en",
					timeZone: "UTC",
					attendees: [],
					earlierOccurrences: [],
					attachments: [],
					data: given,
				},
			}).map((diagnostic) => diagnostic.ruleId);
		expect(found({ "acme:motions": data() })).toContain(
			"core/unknown-category",
		);
		expect(found({ "builtin:motions": data() })).not.toContain(
			"core/unknown-category",
		);
	});

	it.each([
		"text",
		null,
		{},
		{ categories: [] },
		{ categories: [], type: {} },
		{ categories: [], type: {}, available: {} },
	])("is not used when it is something else (%j)", (given) => {
		expect(rules(block, given as never)).not.toContain("unknown-category");
	});
});

describe("the majority placeholder", () => {
	it.each([
		[true, true, []],
		[true, false, [ALLOWED]],
		[false, true, [ALLOWED]],
		[false, false, [ALLOWED]],
	])("type %s and category %s", (type, category, expected) => {
		const motions = data({
			type: { majorityPlaceholder: type, proposerGroup: false },
		});
		expect(
			rules(
				`votes: M/0/1\ncategory: ${category ? "simple" : "strict"}`,
				motions,
			),
		).toEqual(expected);
	});

	it.each([
		"votes: M/0/1",
		"votes: 1/M/0\ncategory: simple",
		"votes: 1/0/M\ncategory: simple",
		"votes:\n  for: M\ncategory: simple",
		"votes:\n  against: [M]\ncategory: simple",
		"votes: M/0/1\ncategory: simple\nstatus: declined",
	])("is refused for %j", (block) => {
		expect(rules(block)).toContain(ALLOWED);
	});

	it("takes the category from the type's default or an earlier occurrence", () => {
		const byType = data({
			type: {
				defaultCategory: "simple",
				majorityPlaceholder: true,
				proposerGroup: false,
			},
		});
		expect(rules("votes: M/0/1", byType)).toEqual([]);
		expect(
			rules(
				"id: M-1\nvotes: M/0/1",
				data({ inheritedCategories: { "M-1": "simple" } }),
			),
		).toEqual([]);
		expect(rules("id: M-2\nvotes: M/0/1")).toEqual([ALLOWED]);
	});

	it.each([
		{ present: false, members: true },
		{ present: true, members: false },
	])("cannot be evaluated with %o", (available) => {
		expect(rules("votes: M/0/1\ncategory: all", data({ available }))).toEqual([
			"majority-not-evaluable",
		]);
	});
});

describe("categories", () => {
	it("names an unknown category and a dangling default", () => {
		expect(rules("category: nothing")).toEqual(["unknown-category"]);
		const dangling = data({
			type: {
				defaultCategory: "gone",
				majorityPlaceholder: false,
				proposerGroup: false,
			},
		});
		expect(rules("votes: 1/0/0", dangling)).toEqual(["unknown-category"]);
		expect(rules("votes: 1/0/0\ncategory: simple", dangling)).toEqual([]);
	});

	it("says nothing without the plugin's data, or for another block", () => {
		expect(rules("category: nothing", null)).toEqual([]);
		expect(rules("category: nothing", data(), "", "other")).toEqual([]);
		expect(rules("category: nothing", data(), "", "decision")).toEqual([
			"unknown-category",
		]);
	});
});

describe("proposers and voters", () => {
	const attendees =
		"attendees:\n  - anna\n  - guest: Gus Guest\n  - person: Twin\n  - 5\n";

	it("resolves a handle or a unique display name", () => {
		expect(rules('proposers: [anna, "Gus Guest"]')).toEqual([]);
		expect(rules("proposers: [nobody]")).toEqual(["unknown-proposer"]);
		expect(rules("proposers: [Twin]")).toEqual(["unknown-proposer"]);
		expect(rules("proposers: [ben]")).toEqual(["archived-reference"]);
		expect(rules("proposers: [nobody]", data({ people: undefined }))).toEqual(
			[],
		);
	});

	it("hints at a proposer who is absent", () => {
		expect(rules("proposers: [anna]", data(), attendees)).toEqual([]);
		expect(rules("proposers: [ben]", data(), attendees)).toEqual([
			"archived-reference",
			"proposer-absent",
		]);
	});

	it("checks voters against the attendees", () => {
		const votes = (names: string) => `votes:\n  for: [${names}]`;
		expect(rules(votes("anna, Anna Lee"), data(), attendees)).toEqual([]);
		expect(rules(votes("ben"), data(), attendees)).toEqual([
			"vote-unknown-name",
		]);
		expect(rules(votes("Gus Guest"), data(), attendees)).toEqual([
			"guest-vote",
		]);
		expect(rules(votes("ben"))).toEqual([]);
		expect(
			rules(votes("zed"), data({ people: undefined }), "attendees: [Zed]\n"),
		).toEqual([]);
	});

	it("matches names and reads attendee lists", () => {
		expect(matchPerson(people, "@ANNA")?.name).toBe("Anna Lee");
		expect(matchPerson(people, "twin")).toBeUndefined();
		expect(attendeesOf("anna")).toEqual([]);
		expect(attendeesOf([null, "a"])).toEqual([{ written: "a", guest: false }]);
	});
});

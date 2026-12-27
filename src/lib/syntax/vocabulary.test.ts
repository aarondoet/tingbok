/*
 * The quick-fix vocabulary: the keys, dates, statuses, flags, block names, kinds and forbidden ancestors
 * that the core fixes choose their candidates from. Plain data, built from the registry and the type.
 */
import { Temporal } from "#lib/time/temporal.ts";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import type { MeetingTypeDefinition, PluginClaim } from "./frontmatter.ts";
import { type Registration, createSyntaxRegistry } from "./registry.ts";
import { dateKindOf, SUPPRESSION_KEY, vocabularyOf } from "./vocabulary.ts";

const registrations: Registration[] = [
	{
		pluginId: "test:todos",
		contribution: {
			lang: "todo",
			bare: "yaml",
			body: "markdown",
			schema: v.object({
				title: v.optional(v.string()),
				remind: v.optional(v.string()),
			}),
			identity: {
				namespace: "T",
				taskLines: true,
				assign: async () => undefined,
			},
		},
	},
	{
		pluginId: "test:motions",
		contribution: {
			lang: "motion",
			aliases: ["proposal"],
			bare: "yaml",
			body: "markdown",
			schema: v.object({
				title: v.optional(v.string()),
			}),
		},
	},
];

const registry = createSyntaxRegistry(registrations);

/** A type with one field of each kind that the vocabulary reads. */
const meetingType = {
	short: "board",
	fields: [
		{ key: "venue", kind: "text" },
		{ key: "start", kind: "datetime" },
		{ key: "day", kind: "date" },
	],
} as unknown as MeetingTypeDefinition;

describe("vocabularyOf: protocol keys and dates", () => {
	it("lists the core keys, the type's fields and the plugin claims, and the core dates", () => {
		const claims: PluginClaim[] = [
			{
				pluginId: "test:claims",
				keys: { ext: v.optional(v.string()) },
			},
		];
		const vocabulary = vocabularyOf({ registry, meetingType, claims });
		expect(vocabulary.keys.protocol).toEqual(
			expect.arrayContaining(["date", "venue", "start", "day", "ext"]),
		);
		expect(vocabulary.dateFields.protocol).toEqual({
			date: "either",
			end: "either",
			start: "datetime",
			day: "date",
		});
	});

	it("uses the core keys alone when there is no meeting type or claim", () => {
		const vocabulary = vocabularyOf({ registry });
		expect(vocabulary.keys.protocol).toContain("date");
		expect(vocabulary.keys.protocol).not.toContain("venue");
		expect(vocabulary.categories).toEqual([]);
	});

	it("takes the categories and proposers from the plugin that owns the motion block", () => {
		const motions = {
			categories: [{ key: "budget" }],
			type: {},
			available: {},
			inheritedCategories: {},
		};
		const people = [
			{ handle: "anna", name: "Anna Lee" },
			{ name: "Ben Ray" },
			{ handle: "old", name: "Old", archived: true },
		];
		const vocabulary = vocabularyOf({
			registry,
			data: { "test:motions": { ...motions, people } },
		});
		expect(vocabulary.categories).toEqual(["budget"]);
		expect(vocabulary.proposers).toEqual(["anna", "Ben Ray"]);

		const nobody = vocabularyOf({
			registry,
			data: { "test:motions": motions },
		});
		expect(nobody.proposers).toEqual([]);
		const others = vocabularyOf({ registry, data: { "test:todos": motions } });
		expect(others.categories).toEqual([]);
	});

	it("has none without a motion block", () => {
		const vocabulary = vocabularyOf({
			registry: createSyntaxRegistry([]),
			data: { "test:motions": {} },
		});
		expect(vocabulary.categories).toEqual([]);
		expect(vocabulary.proposers).toEqual([]);
	});
});

describe("vocabularyOf: blocks", () => {
	it("lists each block type's keys with the suppression key, its date fields, its names and its kind", () => {
		const vocabulary = vocabularyOf({ registry });
		expect(vocabulary.keys.blocks.todo).toEqual(
			expect.arrayContaining(["title", "remind", SUPPRESSION_KEY]),
		);
		expect(vocabulary.blockNames).toEqual(
			expect.arrayContaining(["todo", "motion", "proposal"]),
		);
		expect(vocabulary.kindOfLang.todo).toBe("test:todos/todo");
		expect(vocabulary.kindOfLang.internal).toBe("core/internal");
		expect(vocabulary.dateFields.blocks.todo).toEqual({});
	});

	it("skips a registration that has no language", () => {
		const langless = {
			...registry,
			registrations: [
				...registry.registrations,
				{
					pluginId: "test:inline",
					contribution: { bare: "yaml", body: "none" },
				} as unknown as Registration,
			],
		};
		const vocabulary = vocabularyOf({ registry: langless });
		expect(Object.keys(vocabulary.kindOfLang).sort()).toEqual([
			"internal",
			"motion",
			"todo",
		]);
		expect(vocabulary.blockNames).toEqual(
			expect.arrayContaining(["todo", "motion"]),
		);
	});
});

describe("vocabularyOf: task lines and nesting", () => {
	it("names the task-line kind when a plugin owns task lines", () => {
		expect(vocabularyOf({ registry }).taskLineKind).toBe("test:todos/todo");
	});

	it("names no task-line kind when no plugin owns task lines", () => {
		const withoutOwner = createSyntaxRegistry([
			registrations[1] as Registration,
		]);
		const vocabulary = vocabularyOf({ registry: withoutOwner });
		expect(vocabulary.taskLineKind).toBeUndefined();
		expect("taskLineKind" in vocabulary).toBe(false);
	});

	it("lists the kinds that each kind may not stand inside", () => {
		const vocabulary = vocabularyOf({ registry });
		expect(vocabulary.forbiddenAncestors["test:motions/motion"]).toContain(
			"test:todos/todo",
		);
	});

	it("lists the statuses and the known flags", () => {
		const vocabulary = vocabularyOf({ registry });
		expect(vocabulary.statuses).toEqual(
			registry.statuses.map((entry) => ({
				char: entry.char,
				status: entry.status,
			})),
		);
		expect(vocabulary.flags).toContain("internal");
	});
});

describe("dateKindOf", () => {
	const instance = (cls: unknown) => ({ type: "instance", class: cls });

	it("is either when the union takes a calendar date and a date with its time", () => {
		const schema = {
			type: "optional",
			wrapped: {
				type: "union",
				options: [
					instance(Temporal.PlainDate),
					instance(Temporal.PlainDateTime),
				],
			},
		};
		expect(dateKindOf(schema)).toBe("either");
	});

	it("is a date, or a date with its time, when the union takes only one of them", () => {
		expect(
			dateKindOf({ type: "union", options: [instance(Temporal.PlainDate)] }),
		).toBe("date");
		expect(
			dateKindOf({
				type: "union",
				options: [instance(Temporal.PlainDateTime)],
			}),
		).toBe("datetime");
	});

	it("looks through a piped schema", () => {
		const schema = {
			type: "pipe",
			pipe: [{ type: "union", options: [instance(Temporal.PlainDate)] }],
		};
		expect(dateKindOf(schema)).toBe("date");
	});

	it("is none for a union of other values, and for any other schema", () => {
		expect(
			dateKindOf({ type: "union", options: [{ type: "string" }] }),
		).toBeUndefined();
		expect(dateKindOf({ type: "string" })).toBeUndefined();
	});
});

describe("vocabularyOf: the schema of a block", () => {
	it("reads the keys through an optional or piped object, and none from a schema that is not an object", () => {
		const reg = createSyntaxRegistry([
			{
				pluginId: "test:wrapped",
				contribution: {
					lang: "wrapped",
					bare: "yaml",
					body: "markdown",
					schema: v.optional(v.object({ alpha: v.string() })),
				},
			},
			{
				pluginId: "test:piped",
				contribution: {
					lang: "piped",
					bare: "yaml",
					body: "markdown",
					schema: v.pipe(
						v.object({ beta: v.string() }),
						v.check(() => true),
					),
				},
			},
			{
				pluginId: "test:plain",
				contribution: {
					lang: "plain",
					bare: "yaml",
					body: "markdown",
					schema: v.string(),
				},
			},
		]);
		const vocabulary = vocabularyOf({ registry: reg });
		expect(vocabulary.keys.blocks.wrapped).toContain("alpha");
		expect(vocabulary.keys.blocks.piped).toContain("beta");
		expect(vocabulary.keys.blocks.plain).toEqual([SUPPRESSION_KEY]);
	});
});

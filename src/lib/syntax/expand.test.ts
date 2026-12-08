/*
 * The shorthand expander: the four examples of the editor feature expand to their canonical text
 * (golden tests), relative and locale-dependent dates resolve against a fake clock across DST and
 * locales, and every failure keeps the reason and the warnings visible.
 *
 * The golden fixtures are test-only contributions of the todo, motion and meeting types, with the
 * field tables and shorthand rules of the built-in plugins (which come in later phases).
 */
import type { SyntaxContribution } from "@tingbok/plugin-sdk";
import { Temporal } from "#lib/time/temporal.ts";
import { vPlainDate, vPlainDateTime } from "#lib/time/valibot.ts";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { Document } from "yaml";
import { expand } from "./expand.ts";
import { createSyntaxRegistry, type SyntaxRegistry } from "./registry.ts";

const STATUSES = [
	"open",
	"in-progress",
	"waiting",
	"resolved",
	"cancelled",
] as const;

const todo: SyntaxContribution = {
	lang: "todo",
	bare: "markdown",
	body: "markdown",
	schema: v.object({
		status: v.optional(v.picklist(STATUSES), "open"),
		due: v.optional(vPlainDate()),
		assignees: v.optional(v.array(v.string())),
		tags: v.optional(v.array(v.string())),
		waiting: v.optional(v.string()),
	}),
	abbreviation: { mention: "assignees", form: "taskline" },
};

const motion: SyntaxContribution = {
	lang: "motion",
	bare: "markdown",
	body: "markdown",
	schema: v.object({
		status: v.optional(v.picklist(["open", "accepted", "rejected"])),
		votes: v.optional(v.string()),
		tags: v.optional(v.array(v.string())),
	}),
	abbreviation: {
		enums: { accepted: "status", rejected: "status" },
		positional: [{ pattern: /^\d+\/\d+\/\d+$/, field: "votes" }],
	},
};

const meeting: SyntaxContribution = {
	lang: "meeting",
	bare: "yaml",
	body: "none",
	schema: v.object({
		date: vPlainDateTime(),
		location: v.optional(v.string()),
		agenda: v.optional(v.array(v.string())),
	}),
	abbreviation: {
		mention: "location",
		timeField: "date",
		positional: [{ pattern: /^\d{1,2}\.\d{1,2}\.$/, field: "date" }],
	},
};

const registry: SyntaxRegistry = createSyntaxRegistry([
	{ pluginId: "test:todos", contribution: todo },
	{ pluginId: "test:motions", contribution: motion },
	{ pluginId: "test:meetings", contribution: meeting },
]);

/** A context whose clock reads the given instant, in the given zone and locale. */
function context(now: string, locale = "de", timeZone = "Europe/Berlin") {
	return { locale, timeZone, now: Temporal.Instant.from(now) };
}

/** Tuesday 2026-12-08, 11:00 in Berlin: the default clock of the tests. */
const TUESDAY = context("2026-12-08T10:00:00Z");

describe("expand: the four examples of the editor feature", () => {
	it("expands a todo with a deadline, an assignee and a tag into a task line", () => {
		const result = expand(
			"todo Send minutes @anna due:fri #board",
			registry,
			TUESDAY,
		);
		expect(result).toMatchObject({
			ok: true,
			text: "- [ ] Send minutes {due=2026-12-11 assignees=anna tags=board}\n",
			resolved: [{ field: "due", raw: "fri", value: "2026-12-11" }],
		});
	});

	it("expands a motion with an enum word, a positional vote and a tag into a fence", () => {
		const result = expand(
			"motion accepted 5/1/2 #finances: We buy stuff",
			registry,
			TUESDAY,
		);
		expect(result).toMatchObject({
			ok: true,
			text: [
				"```motion",
				"---",
				"status: accepted",
				"votes: 5/1/2",
				"tags:",
				"  - finances",
				"---",
				"We buy stuff",
				"```",
				"",
			].join("\n"),
		});
	});

	it("expands a meeting with a locale date, a time, a location and an agenda", () => {
		const result = expand(
			"meeting 12.12. 18:00 @room2 agenda:Opening,Budget",
			registry,
			TUESDAY,
		);
		expect(result).toMatchObject({
			ok: true,
			text: [
				"```meeting",
				"date: 2026-12-12 18:00",
				"location: room2",
				"agenda:",
				"  - Opening",
				"  - Budget",
				"```",
				"",
			].join("\n"),
			resolved: [
				{ field: "date", raw: "12.12.", value: "2026-12-12" },
				{ field: "date", raw: "18:00", value: "2026-12-12 18:00" },
			],
		});
	});

	it("expands a waiting todo: the question mark after the type name sets the waiting status", () => {
		const result = expand("todo? Get printer quote due:+1w", registry, TUESDAY);
		expect(result).toMatchObject({
			ok: true,
			text: "- [?] Get printer quote {due=2026-12-15}\n",
		});
	});
});

describe("expand: dates resolve against the clock in the context's zone", () => {
	it("takes a weekday as the next such day strictly after today", () => {
		// 2026-12-11 is a Friday: `fri` on that day is the Friday a week later.
		const onFriday = context("2026-12-11T09:00:00Z");
		expect(expand("todo x due:fri", registry, onFriday)).toMatchObject({
			ok: true,
			resolved: [{ field: "due", value: "2026-12-18" }],
		});
	});

	it("accepts a weekday in the context's locale and its full English name", () => {
		expect(expand("todo x due:freitag", registry, TUESDAY)).toMatchObject({
			ok: true,
			resolved: [{ field: "due", value: "2026-12-11" }],
		});
		expect(expand("todo x due:Friday", registry, TUESDAY)).toMatchObject({
			ok: true,
			resolved: [{ field: "due", value: "2026-12-11" }],
		});
	});

	it("resolves today and tomorrow, and an ISO date stays as written", () => {
		expect(expand("todo x due:today", registry, TUESDAY)).toMatchObject({
			resolved: expect.arrayContaining([
				expect.objectContaining({ value: "2026-12-08" }),
			]),
		});
		expect(expand("todo x due:tomorrow", registry, TUESDAY)).toMatchObject({
			resolved: expect.arrayContaining([
				expect.objectContaining({ value: "2026-12-09" }),
			]),
		});
		expect(expand("todo x due:2027-01-05", registry, TUESDAY)).toMatchObject({
			resolved: expect.arrayContaining([
				expect.objectContaining({ value: "2027-01-05" }),
			]),
		});
	});

	it("adds days, weeks and calendar months, clamped to the end of the month", () => {
		expect(expand("todo x due:+3d", registry, TUESDAY)).toMatchObject({
			resolved: expect.arrayContaining([
				expect.objectContaining({ value: "2026-12-11" }),
			]),
		});
		expect(expand("todo x due:+1w", registry, TUESDAY)).toMatchObject({
			resolved: expect.arrayContaining([
				expect.objectContaining({ value: "2026-12-15" }),
			]),
		});
		const endOfJanuary = context("2027-01-31T10:00:00Z");
		expect(expand("todo x due:+1m", registry, endOfJanuary)).toMatchObject({
			resolved: expect.arrayContaining([
				expect.objectContaining({ value: "2027-02-28" }),
			]),
		});
	});

	it("uses the zone's date, not the UTC date, for today", () => {
		// 2026-12-07 23:30 UTC is already 2026-12-08 in Berlin.
		const lateUtc = context("2026-12-07T23:30:00Z");
		expect(expand("todo x due:today", registry, lateUtc)).toMatchObject({
			resolved: expect.arrayContaining([
				expect.objectContaining({ value: "2026-12-08" }),
			]),
		});
	});

	it("keeps the weekday right across the spring change to daylight saving time", () => {
		// 2027-03-27 23:30 UTC is 2027-03-28 00:30 in Berlin, the day the clocks go forward.
		const dstDay = context("2027-03-27T23:30:00Z");
		expect(expand("todo x due:today", registry, dstDay)).toMatchObject({
			resolved: expect.arrayContaining([
				expect.objectContaining({ value: "2027-03-28" }),
			]),
		});
		expect(expand("todo x due:fri", registry, dstDay)).toMatchObject({
			resolved: expect.arrayContaining([
				expect.objectContaining({ value: "2027-04-02" }),
			]),
		});
		expect(expand("todo x due:+1w", registry, dstDay)).toMatchObject({
			resolved: expect.arrayContaining([
				expect.objectContaining({ value: "2027-04-04" }),
			]),
		});
	});

	it("reads a locale-dependent date in the locale's day and month order", () => {
		// 3.4. is 3 April in German and 4 March in English.
		const de = context("2026-12-08T10:00:00Z", "de");
		const en = context("2026-12-08T10:00:00Z", "en-US");
		expect(expand("meeting 3.4. 09:00", registry, de)).toMatchObject({
			resolved: expect.arrayContaining([
				expect.objectContaining({ value: "2027-04-03" }),
			]),
		});
		expect(expand("meeting 3.4. 09:00", registry, en)).toMatchObject({
			resolved: expect.arrayContaining([
				expect.objectContaining({ value: "2027-03-04" }),
			]),
		});
	});

	it("takes the next such date on or after today, moving to next year once it has passed", () => {
		expect(expand("meeting 12.12. 18:00", registry, TUESDAY)).toMatchObject({
			resolved: expect.arrayContaining([
				expect.objectContaining({ value: "2026-12-12" }),
			]),
		});
		expect(
			expand("meeting 1.1. 18:00", registry, context("2026-12-08T10:00:00Z")),
		).toMatchObject({
			resolved: expect.arrayContaining([
				expect.objectContaining({ value: "2027-01-01" }),
			]),
		});
	});

	it("finds the next 29 February, which skips the years without one", () => {
		const march2027 = context("2027-03-01T10:00:00Z");
		expect(expand("meeting 29.2. 10:00", registry, march2027)).toMatchObject({
			ok: true,
			resolved: expect.arrayContaining([
				expect.objectContaining({ value: "2028-02-29" }),
			]),
		});
	});

	it("fails with the reason when a date does not exist", () => {
		expect(expand("meeting 31.2. 10:00", registry, TUESDAY)).toMatchObject({
			ok: false,
			reason: { key: "expand_invalid_value", inputs: { field: "date" } },
		});
	});
});

describe("expand: the token grammar", () => {
	it("reads the body after ': ' and the lines after the first as the body", () => {
		const result = expand(
			"motion accepted\nWe buy stuff\nand more",
			registry,
			TUESDAY,
		);
		expect(result).toMatchObject({
			ok: true,
			text: "```motion\n---\nstatus: accepted\n---\nWe buy stuff\nand more\n```\n",
		});
	});

	it("keeps free words as the body when the line has no colon", () => {
		expect(expand("motion nonsense", registry, TUESDAY)).toMatchObject({
			ok: true,
			text: "```motion\nnonsense\n```\n",
		});
	});

	it("reads a time of day only when the abbreviation declares a time field", () => {
		// Todos declare no time field: `12:00` is body text, not a time.
		expect(expand("todo call 12:00", registry, TUESDAY)).toMatchObject({
			ok: true,
			text: "- [ ] call 12:00\n",
		});
	});

	it("completes the date whatever the order of the tokens", () => {
		expect(
			expand("meeting 18:00 12.12. @hall", registry, TUESDAY),
		).toMatchObject({
			ok: true,
			resolved: [
				{ field: "date", raw: "12.12.", value: "2026-12-12" },
				{ field: "date", raw: "18:00", value: "2026-12-12 18:00" },
			],
		});
	});

	it("fails when a time has no date to complete", () => {
		expect(expand("meeting 18:00 @hall", registry, TUESDAY)).toMatchObject({
			ok: false,
			reason: { key: "expand_invalid_value" },
		});
	});

	it("collects every @name into a list field, in order", () => {
		expect(expand("todo x @anna @ben", registry, TUESDAY)).toMatchObject({
			ok: true,
			text: "- [ ] x {assignees=anna,ben}\n",
		});
	});

	it("keeps a quoted value with spaces, and does not split a quoted list", () => {
		expect(
			expand('todo Ask waiting:"vendor reply"', registry, TUESDAY),
		).toMatchObject({
			ok: true,
			text: '- [ ] Ask {waiting="vendor reply"}\n',
		});
		expect(
			expand(
				'meeting 12.12. 18:00 agenda:"Opening, Budget"',
				registry,
				TUESDAY,
			),
		).toMatchObject({
			ok: true,
			text: expect.stringContaining("  - Opening, Budget"),
		});
	});

	it("uses the status of a waiting todo as its checkbox, not as an attribute", () => {
		expect(expand("todo? x", registry, TUESDAY)).toMatchObject({
			text: "- [?] x\n",
		});
	});

	it("matches the type name case-insensitively", () => {
		expect(expand("TODO x", registry, TUESDAY)).toMatchObject({ ok: true });
	});

	it("uses the enum word only for the fields its enums name", () => {
		expect(expand("todo accepted", registry, TUESDAY)).toMatchObject({
			text: "- [ ] accepted\n",
		});
	});
});

describe("expand: warnings and failures", () => {
	it("warns about a key the type does not have and drops it", () => {
		expect(expand("todo x color:red", registry, TUESDAY)).toMatchObject({
			ok: true,
			text: "- [ ] x\n",
			warnings: [{ key: "expand_unknown_field", inputs: { field: "color" } }],
		});
	});

	it("warns about @name and #tag when the type has no field for them", () => {
		expect(expand("motion accepted @anna", registry, TUESDAY)).toMatchObject({
			ok: true,
			warnings: [{ key: "expand_no_field", inputs: { field: "mention" } }],
		});
		expect(expand("meeting 12.12. 18:00 #x", registry, TUESDAY)).toMatchObject({
			ok: true,
			warnings: [{ key: "expand_no_field", inputs: { field: "tags" } }],
		});
	});

	it("warns about a question mark on a type without a status field", () => {
		expect(expand("meeting? 12.12. 18:00", registry, TUESDAY)).toMatchObject({
			ok: true,
			warnings: [{ key: "expand_no_field", inputs: { field: "status" } }],
		});
	});

	it("fails when the first word names no type", () => {
		expect(expand("nonsense 1 2", registry, TUESDAY)).toMatchObject({
			ok: false,
			reason: { key: "expand_unknown_type", inputs: { name: "nonsense" } },
		});
	});

	it("fails on an empty line", () => {
		expect(expand("   ", registry, TUESDAY)).toMatchObject({
			ok: false,
			reason: { key: "expand_unknown_type" },
		});
	});

	it("fails when a value does not match its date form", () => {
		expect(expand("todo x due:soon", registry, TUESDAY)).toMatchObject({
			ok: false,
			reason: {
				key: "expand_invalid_value",
				inputs: { field: "due", raw: "soon" },
			},
		});
	});

	it("fails when the schema rejects the result, naming the field", () => {
		expect(expand("todo x status:nope", registry, TUESDAY)).toMatchObject({
			ok: false,
			reason: { key: "expand_invalid_value", inputs: { field: "status" } },
		});
	});

	it("fails a taskline body that spans several lines", () => {
		expect(expand("todo x\nsecond line", registry, TUESDAY)).toMatchObject({
			ok: false,
			reason: { key: "expand_taskline_lines" },
		});
	});

	it("fails a body on a type that declares none", () => {
		expect(
			expand("meeting 12.12. 18:00: notes", registry, TUESDAY),
		).toMatchObject({
			ok: false,
			reason: { key: "expand_body_not_allowed", inputs: { name: "meeting" } },
		});
	});
});

describe("expand: resolvers, forms and the node", () => {
	it("uses a resolver the plugin declares for its field, instead of the core date resolver", () => {
		const custom: SyntaxContribution = {
			...todo,
			abbreviation: {
				mention: "assignees",
				form: "taskline",
				resolvers: { due: (raw) => raw.replace(/^\s+|\s+$/g, "") },
			},
		};
		const own = createSyntaxRegistry([
			{ pluginId: "test:todos", contribution: custom },
		]);
		expect(expand("todo x due:2026-12-24", own, TUESDAY)).toMatchObject({
			ok: true,
			text: "- [ ] x {due=2026-12-24}\n",
		});
	});

	it("chooses the form from the data when the form is a function", () => {
		const byData: SyntaxContribution = {
			...todo,
			abbreviation: {
				mention: "assignees",
				form: (data) =>
					(data as { tags?: string[] }).tags?.length ? "fence" : "taskline",
			},
		};
		const own = createSyntaxRegistry([
			{ pluginId: "test:todos", contribution: byData },
		]);
		expect(expand("todo x #a", own, TUESDAY)).toMatchObject({
			text: expect.stringContaining("```todo"),
		});
		expect(expand("todo x", own, TUESDAY)).toMatchObject({
			text: "- [ ] x\n",
		});
	});

	it("passes the validated data to toNode and uses the node it returns", () => {
		const received: Temporal.PlainDate[] = [];
		const note: SyntaxContribution = {
			lang: "note",
			bare: "yaml",
			body: "none",
			schema: v.object({ due: vPlainDate() }),
			abbreviation: {
				positional: [{ pattern: /^tomorrow$/, field: "due" }],
			},
			toNode(data) {
				const { due } = data as { due: Temporal.PlainDate };
				received.push(due);
				return {
					type: "block",
					access: "public",
					lang: "note",
					pluginId: "test:notes",
					frontMatter: {
						source: "",
						data,
						document: new Document({ due: due.toString() }),
					},
				};
			},
		};
		const own = createSyntaxRegistry([
			{ pluginId: "test:notes", contribution: note },
		]);
		const result = expand("note tomorrow", own, TUESDAY);
		expect(result).toMatchObject({
			ok: true,
			text: "```note\ndue: 2026-12-09\n```\n",
		});
		// toNode received the validated value, a Temporal date, not the text.
		expect(received.map(String)).toEqual(["2026-12-09"]);
	});

	it("never throws, whatever the line", () => {
		const lines = [
			"",
			":",
			": ",
			"todo ?",
			"todo: : :",
			"@ # ? : @@ ##",
			"meeting 99.99. 99:99",
			'todo x a:"unterminated',
			"todo " + "due:+999999999999w",
			"motion 0/0/0 accepted rejected",
		];
		for (const line of lines) {
			expect(() => expand(line, registry, TUESDAY)).not.toThrow();
		}
	});
});

describe("expand: edge cases", () => {
	const custom = (contribution: SyntaxContribution): SyntaxRegistry =>
		createSyntaxRegistry([{ pluginId: "test:custom", contribution }]);

	it("warns about a repeated field and keeps the last value", () => {
		expect(expand("motion accepted rejected", registry, TUESDAY)).toMatchObject(
			{
				ok: true,
				text: "```motion\n---\nstatus: rejected\n---\n```\n",
				warnings: [{ key: "expand_repeated", inputs: { field: "status" } }],
			},
		);
	});

	it("warns about a second time of day and completes the date with the last one", () => {
		expect(
			expand("meeting 12.12. 18:00 19:00", registry, TUESDAY),
		).toMatchObject({
			ok: true,
			resolved: expect.arrayContaining([
				expect.objectContaining({ value: "2026-12-12 19:00" }),
			]),
			warnings: [{ key: "expand_repeated", inputs: { field: "date" } }],
		});
	});

	it("reads an impossible time as body text, which a type without a body refuses", () => {
		for (const line of ["meeting 12.12. 25:00", "meeting 12.12. 12:61"]) {
			expect(expand(line, registry, TUESDAY)).toMatchObject({
				ok: false,
				reason: { key: "expand_body_not_allowed" },
			});
		}
	});

	it("reads a date and time typed in one field", () => {
		expect(
			expand('meeting date:"2026-12-12 18:00"', registry, TUESDAY),
		).toMatchObject({
			ok: true,
			text: expect.stringContaining("date: 2026-12-12 18:00"),
		});
	});

	it("splits words on runs of spaces and keeps a colon inside quotes", () => {
		expect(expand("todo  double  space", registry, TUESDAY)).toMatchObject({
			text: "- [ ] double space\n",
		});
		expect(expand('todo x waiting:"a: b"', registry, TUESDAY)).toMatchObject({
			text: '- [ ] x {waiting="a: b"}\n',
		});
	});

	it("writes a task with no text as its attributes alone", () => {
		expect(expand("todo due:fri", registry, TUESDAY)).toMatchObject({
			ok: true,
			text: "- [ ] {due=2026-12-11}\n",
		});
	});

	it("collects several tags and writes a list that is empty as no attribute", () => {
		expect(expand("todo x #a #b", registry, TUESDAY)).toMatchObject({
			text: "- [ ] x {tags=a,b}\n",
		});
		expect(expand("todo x assignees:,", registry, TUESDAY)).toMatchObject({
			text: "- [ ] x\n",
		});
	});

	it("fails when a plugin's resolver gives no value, and when a date does not exist", () => {
		const refusing = custom({
			...todo,
			abbreviation: {
				mention: "assignees",
				form: "taskline",
				resolvers: { due: () => undefined },
			},
		});
		expect(expand("todo x due:anything", refusing, TUESDAY)).toMatchObject({
			ok: false,
			reason: { key: "expand_invalid_value", inputs: { field: "due" } },
		});
		expect(expand("todo x due:2026-02-30", registry, TUESDAY)).toMatchObject({
			ok: false,
			reason: { key: "expand_invalid_value", inputs: { field: "due" } },
		});
	});

	it("warns about a positional pattern or an enum word whose field the type lacks", () => {
		const lacking = custom({
			lang: "note",
			bare: "markdown",
			body: "markdown",
			schema: v.object({ title: v.optional(v.string()) }),
			abbreviation: {
				positional: [{ pattern: /^x\d$/, field: "nope" }],
				enums: { urgent: "priority" },
			},
		});
		expect(expand("note x1 urgent", lacking, TUESDAY)).toMatchObject({
			ok: true,
			warnings: [
				{ key: "expand_no_field", inputs: { field: "nope" } },
				{ key: "expand_no_field", inputs: { field: "priority" } },
			],
		});
	});

	it("looks a type up by an alias of its abbreviation", () => {
		const aliased = custom({
			...todo,
			abbreviation: {
				mention: "assignees",
				form: "taskline",
				aliases: ["task"],
			},
		});
		expect(expand("task buy milk", aliased, TUESDAY)).toMatchObject({
			text: "- [ ] buy milk\n",
		});
	});

	it("writes a task line for a type without a status field as open", () => {
		const bare = custom({
			abbreviation: { name: "task", form: "taskline" },
			schema: v.object({}),
		});
		expect(expand("task buy milk", bare, TUESDAY)).toMatchObject({
			text: "- [ ] buy milk\n",
		});
	});

	it("writes a fence named by its abbreviation when the type has no block name", () => {
		const named = custom({
			abbreviation: { name: "memo" },
			schema: v.object({}),
		});
		expect(expand("memo hi", named, TUESDAY)).toMatchObject({
			text: "```memo\nhi\n```\n",
		});
	});

	it("keeps the raw body of a text type", () => {
		const chart = custom({
			lang: "chart",
			bare: "text",
			body: "text",
			schema: v.object({}),
			abbreviation: {},
		});
		expect(expand("chart flow", chart, TUESDAY)).toMatchObject({
			text: "```chart\nflow\n```\n",
		});
	});

	it("fails when a schema has no fields for the values it is given", () => {
		const plain = custom({
			abbreviation: { name: "raw" },
			schema: v.string(),
		});
		expect(expand("raw x", plain, TUESDAY)).toMatchObject({
			ok: false,
			reason: { key: "expand_invalid_value", inputs: { field: "" } },
		});
	});

	it("fails a date and time that does not exist", () => {
		expect(
			expand('meeting date:"2026-13-12 18:00"', registry, TUESDAY),
		).toMatchObject({
			ok: false,
			reason: { key: "expand_invalid_value", inputs: { field: "date" } },
		});
	});

	it("fails a shorthand whose abbreviation names no block type with a schema", () => {
		const schemaless = custom({ abbreviation: { name: "bare" } });
		expect(expand("bare x", schemaless, TUESDAY)).toMatchObject({
			ok: false,
			reason: { key: "expand_unknown_type", inputs: { name: "bare" } },
		});
	});

	it("accepts a value of a union that is neither a date nor a list", () => {
		const union = custom({
			abbreviation: { name: "memo" },
			schema: v.object({
				mood: v.optional(v.union([v.string(), v.number()])),
			}),
		});
		expect(expand("memo mood:5", union, TUESDAY)).toMatchObject({
			ok: true,
			text: expect.stringContaining("mood"),
		});
	});

	it("does not hide an error that is not an expansion failure", () => {
		const broken = custom({
			abbreviation: { name: "memo" },
			schema: v.pipe(
				v.object({}),
				v.check(() => {
					throw new Error("boom");
				}),
			),
		});
		expect(() => expand("memo hi", broken, TUESDAY)).toThrow("boom");
	});
});

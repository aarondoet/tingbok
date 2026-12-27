/*
 * The core rules about items: task-line values, assignees, reminders, unknown and reopened IDs, and a very
 * different body. A task line and the owner's block are checked alike.
 */
import type { SyntaxContribution } from "@tingbok/plugin-sdk";
import type { Root } from "mdast";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { checkIds, itemOf } from "./item-rules.ts";
import { type LintContext, lintRoot } from "./lint.ts";
import { parse } from "./parse.ts";
import { createSyntaxRegistry, type Registration } from "./registry.ts";

const todo = {
	lang: "todo",
	bare: "markdown",
	body: "markdown",
	schema: v.object({
		id: v.optional(v.string()),
		status: v.optional(
			v.picklist(["open", "in-progress", "waiting", "resolved", "cancelled"]),
			"open",
		),
		due: v.optional(v.pipe(v.string(), v.regex(/^\d{4}-\d{2}-\d{2}$/, "date"))),
		assignees: v.optional(v.array(v.string())),
		remind: v.optional(v.string()),
	}),
	identity: {
		namespace: "T",
		taskLines: true,
		assign: async () => undefined,
	},
} satisfies SyntaxContribution;

const motion = {
	lang: "motion",
	bare: "yaml",
	body: "markdown",
	schema: v.looseObject({}),
} satisfies SyntaxContribution;

const todos: Registration = { pluginId: "builtin:todos", contribution: todo };
const motions: Registration = {
	pluginId: "builtin:motions",
	contribution: motion,
};
const context: LintContext = {
	locale: "en",
	timeZone: "Europe/Berlin",
	directory: [{ name: "anna" }, { name: "old", archived: true }],
	attendees: [],
	earlierOccurrences: [],
	knownNamespaces: ["T"],
	attachments: [],
	// 2026-12-09 11:00 in Berlin.
	now: Temporal.Instant.from("2026-12-09T10:00:00Z"),
};

/** The rule IDs, with the message inputs that name something, of a lint run over the text. */
function lint(
	text: string,
	extra: Partial<LintContext> = {},
	registrations: Registration[] = [todos, motions],
) {
	const registry = createSyntaxRegistry(registrations);
	return lintRoot(parse(text, registry.parseOptions) as Root, text, {
		registry,
		context: { ...context, ...extra },
	})
		.filter((diagnostic) => diagnostic.ruleId !== "core/date-missing")
		.map((diagnostic) => diagnostic.ruleId);
}

const block = (front: string, body = "Call the printer today.") =>
	`\`\`\`todo\n---\n${front}\n---\n${body}\n\`\`\`\n`;

describe("the values of a task line", () => {
	it("are checked against the owner's schema, with a list split at its commas", () => {
		expect(lint("- [ ] Call {due=2026-12-20 assignees=anna}\n")).toEqual([]);
		expect(lint("- [ ] Call {due=soon}\n")).toEqual(["core/schema-invalid"]);
	});

	it("report a key that the schema does not have, but not the title of a line", () => {
		expect(lint("- [ ] Call {duo=2026-12-20}\n")).toEqual(["core/unknown-key"]);
		expect(lint('- [ ] Call {internal title="Printer"}\n')).toEqual([]);
	});

	it("are not checked without an owner of task lines", () => {
		expect(lint("- [ ] Call {due=soon}\n", {}, [motions])).toEqual([]);
	});
});

describe("an owner or a block that says little", () => {
	it("checks a block without front matter as one without values", () => {
		expect(lint("```todo\nCall the printer.\n```\n")).toEqual([]);
		// A block that a program built may have front matter without data.
		expect(
			itemOf(
				{ type: "block", lang: "todo", frontMatter: {} },
				{ registry: createSyntaxRegistry([todos]), context },
			)?.values,
		).toEqual({});
	});

	it("knows no attribute of an owner whose schema names no fields", () => {
		const open: Registration = {
			pluginId: "builtin:todos",
			contribution: { ...todo, schema: v.record(v.string(), v.unknown()) },
		};
		expect(lint("- [ ] Call {due=2026-12-31}\n", {}, [open])).toEqual([
			"core/unknown-key",
		]);
	});

	it("compares the body of an item that holds no text as an empty one", () => {
		const reported: string[] = [];
		const item = (kind: "taskline" | "block", type: string) => ({
			kind,
			node: { type },
			id: "T-1",
			values: {},
			owned: true,
		});
		checkIds(
			[item("taskline", "listItem"), item("block", "block")],
			[],
			{
				registry: createSyntaxRegistry([todos]),
				context: {
					...context,
					earlierOccurrences: [
						{ id: "T-1", protocolId: "a", body: "Order new office chairs" },
					],
				},
			},
			(ruleId) => reported.push(ruleId),
		);
		expect(reported).toEqual([]);
	});
});

describe("assignees", () => {
	it("names a handle of the directory, on a line and in a block", () => {
		expect(lint("- [ ] Call {assignees=Anna,anna}\n")).toEqual([]);
		expect(lint("- [ ] Call {assignees=nobody}\n")).toEqual([
			"core/unresolved-mention",
		]);
		expect(lint(block("assignees: [old]"))).toEqual([
			"core/archived-reference",
		]);
	});

	it("need a plugin that provides a people directory, whichever it is", () => {
		const nobody = { directory: undefined };
		expect(lint("- [ ] Call {assignees=anna}\n", nobody)).toEqual([
			"core/assignees-without-people",
		]);
		expect(lint("- [ ] Call\n", nobody)).toEqual([]);
		expect(lint(block('assignees: "anna"'), nobody)).toContain(
			"core/assignees-without-people",
		);
		expect(lint("- [ ] Call {assignees=anna}\n", { directory: [] })).toEqual([
			"core/unresolved-mention",
		]);
	});
});

describe("reminders", () => {
	it("flags a relative reminder, and one that has elapsed since the draft", () => {
		expect(lint("- [ ] Call {remind=+10h}\n")).toEqual([
			"core/reminder-relative",
		]);
		expect(
			lint("- [ ] Call {remind=+10h}\n", {
				draftedAt: Temporal.Instant.from("2026-12-08T10:00:00Z"),
			}),
		).toEqual(["core/reminder-in-past", "core/reminder-relative"]);
		expect(
			lint("- [ ] Call {remind=+2w}\n", {
				draftedAt: Temporal.Instant.from("2026-12-08T10:00:00Z"),
			}),
		).toEqual(["core/reminder-relative"]);
	});

	it("flags an absolute value in the past: a date once its day is over, a time once it has come", () => {
		expect(lint("- [ ] Call {remind=2026-12-08}\n")).toEqual([
			"core/reminder-in-past",
		]);
		expect(lint("- [ ] Call {remind=2026-12-09}\n")).toEqual([]);
		expect(lint('- [ ] Call {remind="2026-12-09 11:00"}\n')).toEqual([
			"core/reminder-in-past",
		]);
		expect(lint('- [ ] Call {remind="2026-12-09 11:01"}\n')).toEqual([]);
		expect(lint("- [ ] Call {remind=2026-02-30}\n")).toEqual([]);
		expect(lint("- [ ] Call {remind=later}\n")).toEqual([]);
	});

	it("counts nothing as past without a clock", () => {
		expect(
			lint("- [ ] Call {remind=2020-01-01}\n", { now: undefined }),
		).toEqual([]);
	});
});

describe("IDs from earlier protocols", () => {
	const earlier = (status?: string, body?: string) => [
		{
			id: "T-1",
			protocolId: "a",
			...(status === undefined ? {} : { status }),
			...(body === undefined ? {} : { body }),
		},
	];

	it("flags an ID that no provider knows, on a line, a block and a reference", () => {
		expect(lint("- [ ] Call {#T-9}\n")).toEqual(["core/unknown-id"]);
		expect(lint(block("id: T-9"))).toEqual(["core/unknown-id"]);
		expect(lint("See [[T-9]].\n")).toEqual(["core/unknown-id"]);
		expect(
			lint("- [ ] Call {#T-1}\n\nSee [[T-1]].\n", {
				earlierOccurrences: earlier(),
			}),
		).toEqual([]);
	});

	it("judges only the namespaces that a provider vouches for", () => {
		expect(lint("See [[M-4]] and [[Notes]].\n")).toEqual([]);
		expect(lint("- [ ] Call {#T-9}\n", { knownNamespaces: undefined })).toEqual(
			[],
		);
	});

	it("flags a status that goes back from a closed one", () => {
		const closed = { earlierOccurrences: earlier("resolved") };
		expect(lint("- [ ] Call {#T-1}\n", closed)).toEqual([
			"core/status-reopened",
		]);
		expect(lint("- [-] Call {#T-1}\n", closed)).toEqual([]);
		// A block that names no status inherits it, so nothing is reopened.
		expect(lint(block("id: T-1"), closed)).toEqual([]);
		expect(lint(block("id: T-1\nstatus: open"), closed)).toEqual([
			"core/status-reopened",
		]);
		expect(
			lint("- [ ] Call {#T-1}\n", { earlierOccurrences: earlier("open") }),
		).toEqual([]);
	});

	it("flags a body that shares almost nothing with the earlier one, and judges no short text", () => {
		const body = {
			earlierOccurrences: earlier("open", "Order new chairs for the office"),
		};
		expect(lint("- [ ] Book a meeting room today {#T-1}\n", body)).toEqual([
			"core/id-body-changed",
		]);
		expect(lint("- [ ] Order the new office chairs {#T-1}\n", body)).toEqual(
			[],
		);
		expect(lint("- [ ] Done {#T-1}\n", body)).toEqual([]);
		expect(lint("- [ ] {#T-1}\n", body)).toEqual([]);
		expect(lint(block("id: T-1", "Book a meeting room today."), body)).toEqual([
			"core/id-body-changed",
		]);
	});
});

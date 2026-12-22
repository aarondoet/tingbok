import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { parse } from "../../../lib/syntax/parse.ts";
import { createSyntaxRegistry } from "../../../lib/syntax/registry.ts";
import { issuedOnly, occurrencesOf, stateOf, todosOf } from "./model.ts";

const registry = createSyntaxRegistry([
	{
		pluginId: "builtin:todos",
		contribution: {
			lang: "todo",
			bare: "markdown",
			body: "markdown",
			schema: v.looseObject({}),
			nesting: { inside: { allow: ["core/internal"] } },
			identity: {
				namespace: "T",
				taskLines: true,
				assign: async () => undefined,
			},
		},
	},
]);

const read = (...lines: string[]) =>
	todosOf(parse(lines.join("\n"), registry.parseOptions) as never);

describe("the todos of a protocol", () => {
	it("reads a task line's status, attributes, tags and text", () => {
		const [line] = occurrencesOf(
			read(
				'- [?] Ask @ben about **the** `hall` #money {#T-1 assignees=anna,ben due=2026-12-20 start=2026-12-01 since=2026-12-02 waiting="vendor reply" tags=board remind=+10h}',
			),
		);
		expect(line).toEqual({
			todoId: "T-1",
			position: 0,
			kind: "occurrence",
			access: "public",
			agendaIndex: -1,
			remind: "+10h",
			values: {
				status: "waiting",
				start: "2026-12-01",
				due: "2026-12-20",
				since: "2026-12-02",
				assignees: ["anna", "ben"],
				waiting: "vendor reply",
				tags: ["board", "money"],
				body: "Ask @ben about the hall #money",
			},
		});
	});

	it("leaves out what is not written or not readable, so that it is inherited", () => {
		const [line] = occurrencesOf(
			read('- [x] {#T-1 due=soon remind=later waiting="" assignees=","}'),
		);
		expect(line?.values).toEqual({ status: "resolved" });
		expect(line).not.toHaveProperty("remind");
	});

	it("reads a fence's front matter and body, and the task lines inside it as todos of their own", () => {
		const found = occurrencesOf(
			read(
				"```todo",
				"---",
				"id: T-3",
				"status: in-progress",
				"assignees: [anna]",
				"tags: [hall]",
				"---",
				"Get a quote, see [[T-1]].",
				"",
				"- first step #money",
				"- [ ] a todo of its own #own {#T-4}",
				"",
				"> quoted\\",
				"> twice ![a plan](plan.png) <!-- note -->",
				"```",
			),
		);
		expect(found.map((entry) => entry.todoId)).toEqual(["T-3", "T-4"]);
		expect(found[0]!.values).toEqual({
			status: "in-progress",
			assignees: ["anna"],
			tags: ["hall", "money"],
			body: "Get a quote, see [[T-1]].\n\n- first step #money\n\nquoted\ntwice a plan",
		});
		expect(found[1]!.values).toMatchObject({ tags: ["own"] });
	});

	it("skips items without an ID, of another namespace and fences that cannot be read", () => {
		expect(
			read(
				"- [ ] new",
				"- [ ] a motion {#M-1}",
				"- plain {#T-9}",
				"",
				"```todo",
				"---",
				"id: [",
				"---",
				"```",
				"",
				"```todo",
				"Text only",
				"```",
				"",
				"See [[M-2]].",
			).appearances,
		).toEqual([]);
	});

	it("records references, the agenda item and the access of each place", () => {
		const { appearances } = read(
			"See [[T-7]].",
			"",
			"## One",
			"",
			"- [ ] first {#T-1}",
			"",
			"## Two {internal}",
			"",
			"- [ ] second {#T-2}",
			"",
			"About [[T-1]].",
		);
		expect(
			appearances.map((a) => [a.todoId, a.kind, a.agendaIndex, a.access]),
		).toEqual([
			["T-7", "reference", -1, "public"],
			["T-1", "occurrence", 0, "public"],
			["T-2", "occurrence", 1, "internal"],
			["T-1", "reference", 1, "internal"],
		]);
		expect(appearances.map((a) => a.position)).toEqual([0, 1, 2, 3]);
	});
});

describe("the state of a todo", () => {
	it("starts open and empty", () => {
		expect(stateOf([])).toEqual({
			status: "open",
			assignees: [],
			tags: [],
			body: "",
		});
	});

	it("takes what a later occurrence writes and inherits the rest", () => {
		expect(
			stateOf([
				{ status: "open", due: "2026-12-20", body: "Ask", assignees: ["a"] },
				{ status: "resolved" },
				{ body: "Asked twice" },
			]),
		).toEqual({
			status: "resolved",
			due: "2026-12-20",
			body: "Asked twice",
			assignees: ["a"],
			tags: [],
		});
	});
});

describe("what a program's tree may leave out", () => {
	const task = (...children: object[]) =>
		occurrencesOf(
			todosOf({
				type: "root",
				children: [
					{
						type: "list",
						children: [
							{
								type: "listItem",
								status: "open",
								attributes: { id: "T-1", values: {}, flags: [] },
								children,
							},
						],
					},
				],
			} as never),
		)[0]!.values.body;

	it("reads an image without a text and an empty node as nothing", () => {
		expect(
			task({
				type: "paragraph",
				children: [
					{ type: "text", value: "See" },
					{ type: "image", url: "x.png" },
					{ type: "emphasis" },
				],
			}),
		).toBe("See");
	});

	it("reads a block whose front matter is missing or broken as no todo", () => {
		const block = (frontMatter: object) =>
			todosOf({
				type: "root",
				children: [{ type: "block", lang: "todo", frontMatter, children: [] }],
			} as never).appearances;
		expect(block({})).toEqual([]);
		expect(block({ error: "bad" })).toEqual([]);
	});
});

describe("issuedOnly", () => {
	it("keeps the appearances of issued IDs only, in their order", () => {
		const found = todosOf(
			parse(
				"- [ ] Pay {#T-1}\n- [ ] Call {#T-2}\n\nSee [[T-1]] and [[T-3]].\n",
				registry.parseOptions,
			) as never,
		);
		const kept = issuedOnly(found, new Set(["T-1"]));
		expect(kept.appearances.map((entry) => [entry.todoId, entry.kind])).toEqual(
			[
				["T-1", "occurrence"],
				["T-1", "reference"],
			],
		);
	});

	it("keeps nothing when no ID was issued: a typed ID declares no todo", () => {
		const found = todosOf(
			parse("- [ ] Pay {#T-9}\n", registry.parseOptions) as never,
		);
		expect(issuedOnly(found, new Set()).appearances).toEqual([]);
	});
});

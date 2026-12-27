import { describe, expect, it, vi } from "vitest";
import en from "./messages/en.json" with { type: "json" };
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { parse } from "../../../lib/syntax/parse.ts";
import { createSyntaxRegistry } from "../../../lib/syntax/registry.ts";
import { syntaxContributions, type SyntaxRoot } from "@tingbok/plugin-sdk";
import manifest from "./manifest.ts";
import { occurrencesOf, todosOf } from "./model.ts";
import type { NewTodo } from "./types.ts";
import { todoMarkdown } from "./write.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_todos_", Object.keys(en)),
);

const registry = createSyntaxRegistry(
	syntaxContributions(manifest).map((contribution) => ({
		pluginId: manifest.id,
		contribution,
	})),
);

/** The todo that the compile reads from a text. */
const read = (markdown: string) =>
	occurrencesOf(
		todosOf(parse(markdown, registry.parseOptions) as unknown as SyntaxRoot),
	).map(({ todoId, values }) => ({ todoId, values }));

type Values = Omit<NewTodo, "protocolId" | "typeId" | "anchor">;

describe("the Markdown of a new todo", () => {
	it("is one task line when everything fits on it", () => {
		expect(todoMarkdown("T-7", { text: "Order chairs" })).toBe(
			"- [ ] Order chairs {#T-7}",
		);
		expect(
			todoMarkdown("T-7", {
				text: "Order chairs",
				status: "resolved",
				assignees: ["ada", "work-group"],
				tags: ["hall"],
				start: "2026-12-01",
				due: "2026-12-20",
				since: "2026-12-02",
			}),
		).toBe(
			"- [x] Order chairs {#T-7 assignees=ada,work-group start=2026-12-01 due=2026-12-20 since=2026-12-02 tags=hall}",
		);
	});

	it.each<[string, Values]>([
		["a line", { text: "Order chairs", assignees: ["ada"], tags: ["hall"] }],
		["two paragraphs", { text: "Order chairs\n\nTwenty of them" }],
		[
			"what it waits for",
			{ text: "Order chairs", status: "waiting", waiting: 'the "offer": now' },
		],
		["a name with a space", { text: "Order chairs", assignees: ["Ada L"] }],
		["a tag with a comma", { text: "Order chairs", tags: ["a,b", "c"] }],
	])("is read back as it was given: %s", (_name, given) => {
		const { text, status = "open", ...values } = given;
		expect(read(todoMarkdown("T-7", given))).toEqual([
			{ todoId: "T-7", values: { ...values, status, body: text } },
		]);
	});

	it.each([
		["a fence", "```\n:::\n## Another item"],
		["a longer fence", "`````js\ncode\n`````"],
		["the attributes of a line", "x {#T-9}"],
		["references and code", "[[T-9]] and `code`"],
		["front matter", "---\nid: T-9\n---"],
	])("is not left by a text that holds %s", (_name, text) => {
		const after = "\n\n- [ ] After {#T-8}";
		expect(
			read(todoMarkdown("T-7", { text, assignees: ["ada"] }) + after),
		).toEqual([
			expect.objectContaining({
				todoId: "T-7",
				values: expect.objectContaining({ assignees: ["ada"] }),
			}),
			{ todoId: "T-8", values: { status: "open", body: "After" } },
		]);
	});
});

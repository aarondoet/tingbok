import type { ListItem, Root } from "mdast";
import { describe, expect, it } from "vitest";
import { parse } from "./parse.ts";
import { applyTaskLines, CORE_STATUSES, STATUS_NAME } from "./taskline.ts";

/** The list items of a tree, in document order, nested ones included. */
function itemsOf(tree: Root): ListItem[] {
	const found: ListItem[] = [];
	const walk = (node: unknown): void => {
		const current = node as { type?: string; children?: unknown[] };
		if (current.type === "listItem") {
			found.push(current as ListItem);
		}
		for (const child of current.children ?? []) {
			walk(child);
		}
	};
	walk(tree);
	return found;
}

/** The text of the first paragraph of a list item, with its inline children flattened to text. */
function leadText(item: ListItem): string {
	const paragraph = item.children[0];
	if (paragraph?.type !== "paragraph") {
		return "";
	}
	return paragraph.children
		.map((child) => ("value" in child ? String(child.value) : ""))
		.join("");
}

/** The rule IDs and message keys of an item's diagnostics. */
function reported(item: ListItem) {
	return (item.diagnostics ?? []).map((d) => [d.ruleId, d.message.key]);
}

describe("the status registry", () => {
	it("lists core's five statuses with their characters and identifiers", () => {
		expect(CORE_STATUSES).toEqual([
			{ char: " ", status: "open" },
			{ char: "/", status: "in-progress" },
			{ char: "?", status: "waiting" },
			{ char: "x", status: "resolved" },
			{ char: "-", status: "cancelled" },
		]);
	});

	it("accepts only kebab-case identifiers", () => {
		expect(STATUS_NAME.test("in-progress")).toBe(true);
		expect(STATUS_NAME.test("Done")).toBe(false);
		expect(STATUS_NAME.test("two words")).toBe(false);
		expect(STATUS_NAME.test("-x")).toBe(false);
	});
});

describe("task lines: the checkbox character", () => {
	it("turns the character into the identifier and reads the content", () => {
		const [item] = itemsOf(parse("- [?] Printer quote\n"));
		expect(item?.status).toBe("waiting");
		expect(leadText(item as ListItem)).toBe("Printer quote");
		expect(item?.attributes).toBeUndefined();
		expect(item?.diagnostics).toBeUndefined();
	});

	it("reads the block of a list item with no status, and keeps its text", () => {
		const [item] = itemsOf(parse("- Plain item {#a due=2026-12-05}\n"));
		expect(item).not.toHaveProperty("status");
		expect(item?.attributes).toEqual({
			id: "a",
			values: { due: "2026-12-05" },
			flags: [],
		});
		expect(leadText(item as ListItem)).toBe("Plain item");
	});

	it("keeps the braces of an escaped group as text, and the escape is not in the value", () => {
		const [item] = itemsOf(parse("- Use \\{placeholder}\n"));
		expect(item).not.toHaveProperty("attributes");
		expect(leadText(item as ListItem)).toBe("Use {placeholder}");
	});

	it("reads task lines in nested lists as well", () => {
		const [outer, inner] = itemsOf(parse("- outer\n  - [x] inner\n"));
		expect(outer).not.toHaveProperty("status");
		expect(inner?.status).toBe("resolved");
	});

	it("reads a task line whose content is only the block", () => {
		const [item] = itemsOf(parse("- [x] {#T-12}\n"));
		expect(item?.status).toBe("resolved");
		expect(item?.attributes).toEqual({ id: "T-12", values: {}, flags: [] });
		expect((item as ListItem).children[0]).toMatchObject({
			type: "paragraph",
			children: [],
		});
	});
});

describe("task lines: the trailing block", () => {
	it("reads the ID, the values and the flags, and removes the block from the text", () => {
		const [item] = itemsOf(
			parse("- [ ] Send minutes {#T-17 assignees=anna,ben due=2026-12-05}\n"),
		);
		expect(leadText(item as ListItem)).toBe("Send minutes");
		expect(item?.attributes).toEqual({
			id: "T-17",
			values: { assignees: "anna,ben", due: "2026-12-05" },
			flags: [],
		});
	});

	it("reads quoted values and flags", () => {
		const [item] = itemsOf(
			parse('- [?] Printer {#T-18 waiting="vendor reply" internal}\n'),
		);
		expect(item?.attributes).toEqual({
			id: "T-18",
			values: { waiting: "vendor reply" },
			flags: ["internal"],
		});
	});

	it("takes the status from a status attribute when the line has no character", () => {
		const [item] = itemsOf(parse("- Printer quote {status=waiting}\n"));
		expect(item?.status).toBe("waiting");
		expect(leadText(item as ListItem)).toBe("Printer quote");
		expect(item?.attributes).toEqual({ values: {}, flags: [] });
	});

	it("lets the attribute win over a character that disagrees", () => {
		const [item] = itemsOf(parse("- [x] Printer quote {status=waiting}\n"));
		expect(item?.status).toBe("waiting");
		expect(item?.diagnostics).toBeUndefined();
	});

	it("reports a brace inside a quoted value as a malformed block, and keeps the text", () => {
		const [item] = itemsOf(parse('- [x] text {note="a {b} c" #T-1}\n'));
		expect(item?.attributes).toBeUndefined();
		expect(item?.malformed).toEqual({ group: '{b} c" #T-1}', internal: false });
		expect(leadText(item as ListItem)).toBe('text {note="a {b} c" #T-1}');
	});

	it("keeps an earlier brace in the text when the block is at the end", () => {
		const [item] = itemsOf(parse("- [x] Use {braces} {#T-1}\n"));
		expect(leadText(item as ListItem)).toBe("Use {braces}");
		expect(item?.attributes?.id).toBe("T-1");
	});

	it("keeps the text unchanged when the block is not at the end", () => {
		const [item] = itemsOf(parse("- [x] {#T-1} and more\n"));
		expect(leadText(item as ListItem)).toBe("{#T-1} and more");
		expect(item?.attributes).toBeUndefined();
	});

	it("does not read a block when the line ends in emphasis", () => {
		const [item] = itemsOf(parse("- [x] {#T-1} *emphasis*\n"));
		expect(item?.status).toBe("resolved");
		expect(item?.attributes).toBeUndefined();
		const paragraph = (item as ListItem).children[0];
		expect(paragraph).toMatchObject({ type: "paragraph" });
		expect(
			(paragraph as { children: { type: string }[] }).children.at(-1),
		).toMatchObject({ type: "emphasis" });
	});

	it("reports a block at the end that is not a valid group as malformed", () => {
		const [item] = itemsOf(parse("- [x] Text {bad=}\n"));
		expect(item?.attributes).toBeUndefined();
		expect(item?.malformed).toEqual({ group: "{bad=}", internal: false });
	});

	it("reads the blocks of nested task lines", () => {
		const [outer, inner] = itemsOf(
			parse("- [ ] outer {#A}\n  - [x] inner {#B}\n"),
		);
		expect(outer?.attributes?.id).toBe("A");
		expect(inner?.attributes?.id).toBe("B");
	});
});

describe("task lines: unknown characters and malformed blocks", () => {
	it("keeps an unregistered punctuation character as text and reports it", () => {
		const [item] = itemsOf(parse("- [>] Deferred thing\n"));
		expect(item).not.toHaveProperty("status");
		expect(leadText(item as ListItem)).toBe("[>] Deferred thing");
		expect(item?.diagnostics).toEqual([
			expect.objectContaining({
				ruleId: "core/unknown-status",
				level: "warn",
				message: { key: "diagnostic_unknown_status", inputs: { char: ">" } },
			}),
		]);
	});

	it("uses the status attribute for an unregistered character, and still reports it", () => {
		const [item] = itemsOf(parse("- [>] Deferred thing {status=deferred}\n"));
		expect(item?.status).toBe("deferred");
		expect(reported(item as ListItem)).toEqual([
			["core/unknown-status", "diagnostic_unknown_status"],
		]);
	});

	it("does not report a bracketed word or digit that is not a checkbox", () => {
		for (const text of [
			"- [1] see note\n",
			"- [ab] two letters\n",
			"- [x]word\n",
			"- [>]\n",
		]) {
			const [item] = itemsOf(parse(text));
			expect(item?.diagnostics, text).toEqual(
				text === "- [>]\n"
					? [expect.objectContaining({ ruleId: "core/unknown-status" })]
					: undefined,
			);
		}
	});

	it("keeps a malformed block as text and reports it on a task line", () => {
		const [item] = itemsOf(parse('- [x] Text {a="unclosed}\n'));
		expect(item?.status).toBe("resolved");
		expect(leadText(item as ListItem)).toBe('Text {a="unclosed}');
		expect(item?.malformed).toEqual({
			group: '{a="unclosed}',
			internal: false,
		});
		expect(reported(item as ListItem)).toEqual([
			["core/malformed-attributes", "diagnostic_malformed_attributes"],
		]);
	});

	it("marks a malformed block that mentions internal as internal, and still keeps the text", () => {
		const [item] = itemsOf(parse('- [x] Secret {internal a="open}\n'));
		expect(item?.malformed).toEqual({
			group: '{internal a="open}',
			internal: true,
		});
		expect(leadText(item as ListItem)).toBe('Secret {internal a="open}');
	});

	it("marks an unclosed group that mentions internal as internal, with no closing brace", () => {
		const [item] = itemsOf(parse("- [x] Secret {internal\n"));
		expect(item?.malformed).toEqual({ group: "{internal", internal: true });
		expect(leadText(item as ListItem)).toBe("Secret {internal");
	});

	it("does not report an unclosed group that does not mention internal", () => {
		const [item] = itemsOf(parse("- [x] Set x {to 5\n"));
		expect(item?.status).toBe("resolved");
		expect(item?.malformed).toBeUndefined();
		expect(item?.diagnostics).toBeUndefined();
	});

	it("marks a line internal when an earlier group names internal, even though its own block parses", () => {
		const [item] = itemsOf(
			parse("- [ ] Prepare {internal #T-31} SECRET {#T-1}\n"),
		);
		expect(item?.attributes?.id).toBe("T-1");
		expect(item?.malformed).toEqual({
			group: "{internal #T-31}",
			internal: true,
		});
		expect(leadText(item as ListItem)).toBe("Prepare {internal #T-31} SECRET");
		expect(reported(item as ListItem)).toEqual([
			["core/malformed-attributes", "diagnostic_malformed_attributes"],
		]);
	});

	it("marks a line internal when an unclosed earlier group names internal before a parsed block", () => {
		const [item] = itemsOf(parse("- [ ] Prepare {internal SECRET {#T-1}\n"));
		expect(item?.attributes?.id).toBe("T-1");
		expect(item?.malformed).toEqual({
			group: "{internal SECRET ",
			internal: true,
		});
	});

	it("does not mark a line internal for an escaped earlier group", () => {
		const [item] = itemsOf(parse("- [ ] Keep \\{internal} text {#T-1}\n"));
		expect(item?.attributes?.id).toBe("T-1");
		expect(item?.malformed).toBeUndefined();
	});

	it("does not mark a line internal for an earlier group without the word internal", () => {
		const [item] = itemsOf(parse("- [ ] Set {to 5} text {#T-1}\n"));
		expect(item?.attributes?.id).toBe("T-1");
		expect(item?.malformed).toBeUndefined();
	});

	it("records a malformed block of a list item that is not a task line, and keeps its text", () => {
		const [item] = itemsOf(parse('- Plain {a="x}\n'));
		expect(item?.malformed).toEqual({ group: '{a="x}', internal: false });
		expect(item?.diagnostics?.map((d) => d.ruleId)).toEqual([
			"core/malformed-attributes",
		]);
		expect(leadText(item as ListItem)).toBe('Plain {a="x}');
	});
});

describe("task lines: edge cases", () => {
	it("leaves an empty list item alone", () => {
		const [item] = itemsOf(parse("-\n"));
		expect(item).not.toHaveProperty("status");
		expect(item?.diagnostics).toBeUndefined();
	});

	it("does not report an unknown character when the line starts with emphasis", () => {
		const [item] = itemsOf(parse("- *a* [>] x\n"));
		expect(item?.diagnostics).toBeUndefined();
	});

	it("keeps the character of a status that the given statuses do not list", () => {
		const tree = {
			type: "root",
			children: [
				{
					type: "list",
					ordered: false,
					start: null,
					spread: false,
					children: [
						{
							type: "listItem",
							spread: false,
							checked: null,
							status: "x",
							children: [
								{
									type: "paragraph",
									children: [{ type: "text", value: "a" }],
								},
							],
						},
					],
				},
			],
		} as unknown as Root;
		applyTaskLines(tree, [], "");
		expect(itemsOf(tree)[0]?.status).toBe("x");
	});
});

describe("applyTaskLines", () => {
	it("is idempotent: a second pass over the same tree changes nothing", () => {
		const text = "- [ ] Send minutes {#T-17 due=2026-12-05}\n- [>] x\n";
		const tree = parse(text);
		const once = structuredClone(tree);
		applyTaskLines(tree, CORE_STATUSES, text);
		expect(tree).toEqual(once);
	});

	it("maps the characters of the statuses it is given", () => {
		const tree = parse("- [a] custom\n", {
			statuses: [{ char: "a", status: "custom" }],
		});
		expect(itemsOf(tree)[0]?.status).toBe("custom");
	});
});

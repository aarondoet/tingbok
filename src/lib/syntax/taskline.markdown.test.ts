import type { ListItem, Root } from "mdast";
import remarkStringify from "remark-stringify";
import { unified } from "unified";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parse } from "./parse.ts";
import {
	CORE_STATUSES,
	fitsOnLine,
	type StatusEntry,
	taskLineHandlers,
	withTaskMarkers,
} from "./taskline.ts";

/** The task-line serializer: the markers and blocks, then the default handlers. */
function serialize(
	tree: Root,
	statuses: readonly StatusEntry[] = CORE_STATUSES,
) {
	return unified()
		.use(remarkStringify, { bullet: "-", handlers: taskLineHandlers })
		.stringify(withTaskMarkers(tree, statuses))
		.toString();
}

/** The list items of a tree, in document order. */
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

/** The task fields of every item: what a line means, not how it was written. */
function meaningOf(text: string, statuses?: readonly StatusEntry[]): unknown {
	return itemsOf(parse(text, { statuses })).map((item) => ({
		status: item.status,
		attributes: item.attributes,
		malformed: item.malformed,
		body: JSON.stringify(item.children, (key, value) =>
			key === "position" ? undefined : value,
		),
	}));
}

describe("serializing task lines", () => {
	it("writes the canonical form of the examples of the document format unchanged", () => {
		for (const line of [
			"- [ ] Send minutes {#T-17 assignees=anna,ben due=2026-12-05}\n",
			'- [?] Printer quote {#T-18 waiting="vendor reply" since=2026-11-20}\n',
			"- [x] Book room for next meeting {#T-12}\n",
			"- [/] Draft the agenda\n",
			"- [-] Dropped {internal}\n",
		]) {
			expect(serialize(parse(line)), line).toBe(line);
		}
	});

	it("writes a status attribute as the checkbox character when a character is registered", () => {
		expect(serialize(parse("- Printer {status=waiting}\n"))).toBe(
			"- [?] Printer\n",
		);
		expect(serialize(parse("- [x] Printer {status=waiting}\n"))).toBe(
			"- [?] Printer\n",
		);
	});

	it("keeps a status without a registered character as a status attribute", () => {
		const statuses = [...CORE_STATUSES, { char: "+", status: "deferred" }];
		expect(serialize(parse("- [+] Later\n", { statuses }), statuses)).toBe(
			"- [+] Later\n",
		);
		expect(serialize(parse("- Later {status=parked}\n"))).toBe(
			"- Later {status=parked}\n",
		);
		expect(serialize(parse("- {status=parked}\n"))).toBe("- {status=parked}\n");
	});

	it("writes a task without content with its status attribute, and one with a block with its character", () => {
		expect(serialize(parse("- {status=resolved}\n"))).toBe(
			"- {status=resolved}\n",
		);
		expect(serialize(parse("- [x] {#T-1}\n"))).toBe("- [x] {#T-1}\n");
	});

	it("writes a block after content that ends in emphasis", () => {
		expect(serialize(parse("- [x] *a* {#T-1}\n"))).toBe("- [x] *a* {#T-1}\n");
	});

	it("does not change the tree it is given", () => {
		const tree = parse("- [ ] Send minutes {#T-17 due=2026-12-05}\n");
		const before = JSON.stringify(tree);
		withTaskMarkers(tree, CORE_STATUSES);
		expect(JSON.stringify(tree)).toBe(before);
	});

	it("adds the paragraph a task item lacks, and leaves items without a status alone", () => {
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
							status: "resolved",
							children: [],
						},
						{
							type: "listItem",
							spread: false,
							checked: null,
							children: [
								{
									type: "paragraph",
									children: [{ type: "text", value: "plain" }],
								},
							],
						},
					],
				},
			],
		} as unknown as Root;
		expect(serialize(tree)).toBe("- {status=resolved}\n- plain\n");
	});

	it("keeps the meaning when a line is parsed, written and parsed again", () => {
		for (const line of [
			"- [x] a {#b c=d e}\n",
			'- [?] text {note="x y" internal}\n',
			"- Plain {status=parked} and more\n",
		]) {
			const written = serialize(parse(line));
			expect(meaningOf(written), line).toEqual(meaningOf(line));
		}
	});
});

describe("the line-vs-fence predicate", () => {
	it("accepts a task that is one paragraph of text with a block", () => {
		expect(
			fitsOnLine(itemsOf(parse("- [x] Send {#T-1 due=x}\n"))[0] as ListItem),
		).toBe(true);
	});

	it("refuses an item with a nested block", () => {
		expect(
			fitsOnLine(itemsOf(parse("- [x] outer\n  - inner\n"))[0] as ListItem),
		).toBe(false);
	});

	it("refuses an item whose text holds a line break", () => {
		expect(
			fitsOnLine(itemsOf(parse("- [x] one\n  two\n"))[0] as ListItem),
		).toBe(false);
		expect(
			fitsOnLine(itemsOf(parse("- [x] one\\\n  two\n"))[0] as ListItem),
		).toBe(false);
	});

	it("refuses an item whose attribute value cannot be written, so the line would not read back", () => {
		const [item] = itemsOf(parse("- [x] text {a=b}\n")) as ListItem[];
		const unwritable = {
			...item,
			attributes: { values: { a: "b*c" }, flags: [] },
		} as ListItem;
		expect(fitsOnLine(unwritable)).toBe(false);
	});

	it("refuses an item whose text ends in a closing brace, which a line would read as a block", () => {
		expect(fitsOnLine(itemsOf(parse("- [x] a }\n"))[0] as ListItem)).toBe(
			false,
		);
	});

	it("accepts a text that ends in emphasis, even when the emphasis holds a brace", () => {
		expect(fitsOnLine(itemsOf(parse("- [x] *a}*\n"))[0] as ListItem)).toBe(
			true,
		);
	});

	it("accepts a line without text, and refuses an item that has no paragraph", () => {
		expect(fitsOnLine(itemsOf(parse("- [x]\n"))[0] as ListItem)).toBe(true);
		expect(
			fitsOnLine({ type: "listItem", spread: false, children: [] } as ListItem),
		).toBe(false);
	});

	it("refuses an item that has code, which is a single node, only when it breaks the line", () => {
		expect(fitsOnLine(itemsOf(parse("- [x] `code`\n"))[0] as ListItem)).toBe(
			true,
		);
	});
});

/** A word of body text: letters, digits and a little punctuation, never a brace or a marker. */
const word = fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9.,:;()-]{0,7}$/);

/** A key of an attribute: lowercase, kebab-case, and not `status`. */
const key = fc
	.stringMatching(/^[a-z][a-z0-9-]{0,5}$/)
	.filter((name) => name !== "status");

/** A value: writable, with spaces, commas and punctuation the grammar reads. */
const value = fc.stringMatching(/^[A-Za-z0-9 ,:+%#-]{1,10}$/);

/** The writable ID of a block. */
const identifier = fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9-]{0,6}$/);

/** One task line as an author may write it: a character or a status attribute, a body and a block. */
const taskLine = fc
	.record({
		char: fc.constantFrom(...CORE_STATUSES.map((entry) => entry.char), ""),
		unknownStatus: fc.constantFrom("parked", "deferred", "urgent"),
		words: fc.array(word, { minLength: 0, maxLength: 4 }),
		id: fc.option(identifier, { nil: undefined }),
		names: fc.uniqueArray(key, { minLength: 0, maxLength: 4 }),
		values: fc.array(value, { minLength: 0, maxLength: 4 }),
		flags: fc.uniqueArray(key, { minLength: 0, maxLength: 2 }),
		attributeOnly: fc.boolean(),
	})
	.map((line) => {
		const pairs = line.names.map((name, index) => {
			const text = line.values[index] ?? "x";
			const bare = /^[A-Za-z0-9,:+%#-]+$/.test(text);
			return `${name}=${bare ? text : `"${text}"`}`;
		});
		const flags = line.flags.filter((flag) => !line.names.includes(flag));
		const tokens = [
			...(line.id === undefined ? [] : [`#${line.id}`]),
			...pairs,
			...flags,
		];
		const attributeOnly = line.char === "" || line.attributeOnly;
		const prefix = attributeOnly ? "" : `[${line.char}] `;
		const block = attributeOnly
			? [...tokens, `status=${line.unknownStatus}`]
			: tokens;
		const body = line.words.join(" ");
		const blockText = block.length === 0 ? "" : ` {${block.join(" ")}}`;
		const content = `${prefix}${body}${blockText}`.trimEnd();
		return `- ${content === "" ? "[ ]" : content}\n`;
	});

describe("task lines: property", () => {
	it("writes a parsed line in one canonical form, and that form is stable", async () => {
		await fc.assert(
			fc.property(taskLine, (line) => {
				const once = serialize(parse(line));
				expect(serialize(parse(once))).toBe(once);
			}),
			{ numRuns: 300 },
		);
	});

	it("keeps the meaning of every task line through the writer", async () => {
		await fc.assert(
			fc.property(taskLine, (line) => {
				const written = serialize(parse(line));
				expect(meaningOf(written)).toEqual(meaningOf(line));
			}),
			{ numRuns: 300 },
		);
	});
});

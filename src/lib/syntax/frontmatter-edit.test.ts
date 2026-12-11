/*
 * The front-matter form: the fields a schema generates, and the structured edit that writes one key
 * of a front matter (the protocol's own or a block's). Golden tests pin the text after each edit: the
 * comments, the key order and the layout of the other keys must survive (ADR 0052).
 */
import * as Y from "@y/y";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { applyStructuredEdit } from "./edit.ts";
import { effectiveSchema } from "./frontmatter.ts";
import { formFieldsOf, frontMatterEdit } from "./frontmatter-edit.ts";
import { parse } from "./parse.ts";
import { createSyntaxRegistry, type SyntaxRegistry } from "./registry.ts";

const registry: SyntaxRegistry = createSyntaxRegistry([
	{
		pluginId: "test:notes",
		contribution: {
			lang: "note",
			bare: "yaml",
			body: "markdown",
			schema: v.object({ owner: v.optional(v.string()) }),
		},
	},
]);

/** Applies one front-matter edit to a text and returns the text it writes. */
function editText(
	text: string,
	index: number,
	expected: string,
	key: string,
	value: unknown,
): string {
	const ytext = new Y.Doc().get("source");
	ytext.insert(0, text);
	applyStructuredEdit(
		ytext,
		frontMatterEdit(index, expected, key, value),
		"test-origin",
		registry,
	);
	return ytext.toString();
}

const PROTOCOL = [
	"---",
	"# the meeting",
	"type: board",
	"date: 2026-12-01 18:00   # local time",
	"title: Quarterly   # short",
	"---",
	"",
	"# Welcome",
	"",
].join("\n");

/** The YAML of the protocol's front matter, as the bridge gives it to the form. */
const PROTOCOL_YAML = [
	"# the meeting",
	"type: board",
	"date: 2026-12-01 18:00   # local time",
	"title: Quarterly   # short",
].join("\n");

describe("formFieldsOf", () => {
	it("generates one field per key of the effective schema, with its kind and whether it is required", () => {
		const schema = effectiveSchema(
			{
				short: "board",
				fields: [
					{ key: "room", label: {}, kind: "text", required: true },
					{ key: "note", label: {}, kind: "longtext", required: false },
					{ key: "seats", label: {}, kind: "number", required: false },
					{ key: "public", label: {}, kind: "bool", required: false },
					{
						key: "phase",
						label: {},
						kind: "enum",
						required: true,
						options: [
							{ value: "draft", label: {} },
							{ value: "final", label: {} },
						],
					},
					{ key: "chairs", label: {}, kind: "persons", required: true },
				],
			},
			[
				{
					pluginId: "builtin:attendance",
					keys: {
						attendees: v.optional(v.array(v.string())),
					},
				},
			],
		);
		const fields = formFieldsOf(schema);
		expect(
			fields.map(({ key, kind, required, options }) => ({
				key,
				kind,
				required,
				options,
			})),
		).toEqual([
			{ key: "date", kind: "text", required: true, options: [] },
			{ key: "end", kind: "text", required: false, options: [] },
			{ key: "title", kind: "text", required: false, options: [] },
			{ key: "room", kind: "text", required: true, options: [] },
			{ key: "note", kind: "text", required: false, options: [] },
			{ key: "seats", kind: "number", required: false, options: [] },
			{ key: "public", kind: "boolean", required: false, options: [] },
			{
				key: "phase",
				kind: "choice",
				required: true,
				options: ["draft", "final"],
			},
			{ key: "chairs", kind: "list", required: true, options: [] },
			{ key: "attendees", kind: "list", required: false, options: [] },
		]);
	});

	it("reads each entry's kind through optional and nullable wrappers", () => {
		const fields = formFieldsOf(
			v.object({
				status: v.optional(v.picklist(["open", "done"]), "open"),
				urgent: v.optional(v.boolean()),
				points: v.nullable(v.number()),
				note: v.optional(v.nullable(v.string())),
				tags: v.array(v.string()),
			}),
		);
		expect(fields).toEqual([
			{
				key: "status",
				kind: "choice",
				required: false,
				options: ["open", "done"],
			},
			{ key: "urgent", kind: "boolean", required: false, options: [] },
			{ key: "points", kind: "number", required: false, options: [] },
			{ key: "note", kind: "text", required: false, options: [] },
			{ key: "tags", kind: "list", required: true, options: [] },
		]);
	});

	it("gives no fields when there is no schema or it has no entries", () => {
		expect(formFieldsOf(undefined)).toEqual([]);
		expect(formFieldsOf(v.string())).toEqual([]);
	});
});

describe("frontMatterEdit on the protocol's front matter", () => {
	const index = 0;

	it("changes one value and keeps the comments, the key order and the other lines", () => {
		expect(editText(PROTOCOL, index, PROTOCOL_YAML, "title", "Annual")).toBe(
			[
				"---",
				"# the meeting",
				"type: board",
				"date: 2026-12-01 18:00 # local time",
				"title: Annual # short",
				"---",
				"",
				"# Welcome",
				"",
			].join("\n"),
		);
	});

	it("keeps a comment in front of the first key when another key changes", () => {
		const after = editText(
			PROTOCOL,
			index,
			PROTOCOL_YAML,
			"date",
			"2027-01-05",
		);
		expect(after.startsWith("---\n# the meeting\ntype: board\n")).toBe(true);
		expect(after).toContain("date: 2027-01-05 # local time");
	});

	it("adds a key at the end, and removes one with `undefined`", () => {
		const added = editText(PROTOCOL, index, PROTOCOL_YAML, "end", "20:30");
		expect(added).toContain("title: Quarterly # short\nend: 20:30\n---");
		const removed = editText(
			PROTOCOL,
			index,
			PROTOCOL_YAML,
			"title",
			undefined,
		);
		expect(removed).toContain("date: 2026-12-01 18:00 # local time\n---");
		expect(removed).not.toContain("title");
	});

	it("writes a number and a boolean as YAML values", () => {
		const text = "---\nseats: 4\n---\n";
		const yaml = "seats: 4";
		expect(editText(text, index, yaml, "seats", 12)).toBe(
			"---\nseats: 12\n---\n",
		);
		expect(editText(text, index, yaml, "open", true)).toBe(
			"---\nseats: 4\nopen: true\n---\n",
		);
	});

	it("writes a list as a YAML sequence", () => {
		const text = "---\ntitle: A\n---\n";
		expect(
			editText(text, index, "title: A", "chairs", ["@ada", "@grace"]),
		).toBe('---\ntitle: A\nchairs:\n  - "@ada"\n  - "@grace"\n---\n');
	});

	it("creates the front matter when the text has an empty one", () => {
		expect(editText("---\n---\n", index, "", "title", "First")).toBe(
			"---\ntitle: First\n---\n",
		);
	});

	it("leaves an empty front matter when its last key is removed", () => {
		expect(
			editText("---\ntitle: A\n---\n", index, "title: A", "title", undefined),
		).toBe("---\n---\n");
	});

	it("changes nothing when the form read other text than the one written", () => {
		expect(editText(PROTOCOL, index, "title: Old", "title", "New")).toBe(
			PROTOCOL,
		);
	});

	it("changes nothing when removing a key the front matter does not have", () => {
		expect(editText(PROTOCOL, index, PROTOCOL_YAML, "owner", undefined)).toBe(
			PROTOCOL,
		);
	});

	it("changes nothing when the front matter is not a mapping", () => {
		const text = "---\n- one\n- two\n---\n";
		expect(editText(text, index, "- one\n- two", "title", "A")).toBe(text);
	});

	it("changes nothing when there is no node at the index", () => {
		expect(editText(PROTOCOL, 9, PROTOCOL_YAML, "title", "A")).toBe(PROTOCOL);
	});

	it("changes nothing when the node at the index is not a front matter or a block", () => {
		const text = "# Heading\n";
		expect(editText(text, index, "", "title", "A")).toBe(text);
	});
});

describe("frontMatterEdit on a block's front matter", () => {
	const block = [
		"```note",
		"---",
		"# the owner",
		"owner: ada   # lead",
		"---",
		"Body text",
		"```",
		"",
	].join("\n");
	const yaml = "# the owner\nowner: ada   # lead\n";

	it("keeps the comments and changes one value of the block", () => {
		expect(editText(block, 0, yaml, "owner", "grace")).toBe(
			[
				"```note",
				"---",
				"# the owner",
				"owner: grace # lead",
				"---",
				"Body text",
				"```",
				"",
			].join("\n"),
		);
	});

	it("adds a key to a block without front matter", () => {
		const plain = "```note\n```\n";
		expect(editText(plain, 0, "", "owner", "grace")).toBe(
			"```note\nowner: grace\n```\n",
		);
	});

	it("changes nothing when the form read other front matter", () => {
		expect(editText(block, 0, "owner: old", "owner", "grace")).toBe(block);
	});

	it("reads the block that stands at the index, not the one before it", () => {
		const text = `${block}\n\`\`\`note\n---\nowner: bob\n---\n\`\`\`\n`;
		const after = editText(text, 1, "owner: bob\n", "owner", "carol");
		expect(after.startsWith(block)).toBe(true);
		expect(after).toContain("owner: carol");
	});

	it("changes nothing for a removed key that a block's front matter does not have", () => {
		expect(editText(block, 0, yaml, "title", undefined)).toBe(block);
	});

	it("keeps an empty front matter in a block whose body would otherwise read as front matter", () => {
		expect(editText(block, 0, yaml, "owner", undefined)).toBe(
			"```note\n---\n---\nBody text\n```\n",
		);
	});

	it("parses the block it writes back", () => {
		const after = editText(block, 0, yaml, "owner", "grace");
		const node = parse(after, registry.parseOptions).children[0] as unknown as {
			type: string;
		};
		expect(node.type).toBe("block");
	});
});

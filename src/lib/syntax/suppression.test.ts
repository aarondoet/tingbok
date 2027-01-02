import type { SyntaxContribution } from "@tingbok/plugin-sdk";
import type { Root } from "mdast";
import * as fc from "fast-check";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { publicTitleOf } from "./internal.ts";
import { lintRoot, type LintContext, type LintOptions } from "./lint.ts";
import { createSyntaxRegistry, type Registration } from "./registry.ts";
import { parse } from "./parse.ts";
import { serialize } from "./serialize.ts";
import {
	REASON_LIMIT,
	type SuppressionRead,
	type SuppressionRecord,
	commentRunStart,
	lastContent,
	readInstanceComment,
	readKey,
	readScopeAttributes,
	readSuppressions,
	readYamlComment,
	spaceSuppressionComments,
	withoutSuppressionKey,
} from "./suppression.ts";
import { isSuppressionHtml, isSuppressionNode } from "./suppression-comment.ts";

/** Block types for the tests: a Markdown body, and a raw body that no syntax reads. */
const flowchart = {
	lang: "flowchart",
	schema: v.looseObject({}),
} satisfies SyntaxContribution;

const diagram = {
	lang: "diagram",
	body: "text",
	bare: "text",
	schema: v.looseObject({}),
} satisfies SyntaxContribution;

const registrations: Registration[] = [
	{ pluginId: "acme:flow", contribution: flowchart },
	{ pluginId: "acme:flow", contribution: diagram },
];

const registry = createSyntaxRegistry(registrations);

/** Reads every suppression of a text through the full parse. */
function read(text: string): SuppressionRecord[] {
	return readSuppressions(parse(text, registry.parseOptions), text);
}

/** The records as small comparable values: form, line, node type and the read. */
function summary(text: string) {
	return read(text).map((record) => ({
		form: record.form,
		line: record.line,
		node: record.node.type,
		read: record.read,
	}));
}

/** The text of a parse written back with its source (verbatim where nothing changed). */
const roundTrip = (text: string) =>
	serialize(parse(text, registry.parseOptions), registry, { source: text });

/** The canonical text of a parse: every line written from the tree. */
const canonical = (text: string) =>
	serialize(parse(text, registry.parseOptions), registry, {});

/** The read of the one suppression a text holds. */
function onlyRead(text: string): SuppressionRead {
	const records = read(text);
	expect(records).toHaveLength(1);
	return (records[0] as SuppressionRecord).read;
}

/** A problem of a malformed read, for table tests. */
function problemOf(text: string): string {
	const found = onlyRead(text);
	if (found.ok) {
		throw new Error(
			`expected a malformed suppression in ${JSON.stringify(text)}`,
		);
	}
	return found.problem;
}

const LONG = "x".repeat(REASON_LIMIT);

describe("instance comments (form a)", () => {
	it.each([
		[
			"a single rule",
			"text <!-- lint-ignore core/image-alt -->",
			[{ rule: "core/image-alt" }],
		],
		[
			"several rules without spaces",
			"text <!-- lint-ignore core/a,core/b -->",
			[{ rule: "core/a" }, { rule: "core/b" }],
		],
		[
			"a reason with escaped quotes and backslashes",
			'text <!-- lint-ignore core/a reason="say \\"hi\\" \\\\ there" -->',
			[{ rule: "core/a", reason: 'say "hi" \\ there' }],
		],
		[
			"a reason with punctuation and Markdown markers",
			'text <!-- lint-ignore core/a reason="see *minutes*, @anna & _more_" -->',
			[{ rule: "core/a", reason: "see *minutes*, @anna & _more_" }],
		],
		[
			"an empty reason",
			'text <!-- lint-ignore core/a reason="" -->',
			[{ rule: "core/a", reason: "" }],
		],
		[
			"a reason of exactly the limit",
			`text <!-- lint-ignore core/a reason="${LONG}" -->`,
			[{ rule: "core/a", reason: LONG }],
		],
		[
			"a plugin rule with an instance part",
			"text <!-- lint-ignore builtin:attendance/same-name-guest -->",
			[{ rule: "builtin:attendance/same-name-guest" }],
		],
		[
			"an element of text before it on the line",
			"*Emphasis* <!-- lint-ignore core/a -->",
			[{ rule: "core/a" }],
		],
		[
			"a plugin rule with an instance and no space after the opener",
			"text <!--lint-ignore acme:style/phrase:asap-->",
			[{ rule: "acme:style/phrase:asap" }],
		],
	])("reads %s", (_name, text, items) => {
		expect(onlyRead(text)).toEqual({ ok: true, items });
	});

	it.each([
		["a bare keyword", "text <!-- lint-ignore -->", "bare"],
		[
			"a keyword with an equals sign",
			"text <!-- lint-ignore=core/a -->",
			"bare",
		],
		["a reason without rules", 'text <!-- lint-ignore reason="x" -->', "bare"],
		[
			"an empty entry at the end",
			"text <!-- lint-ignore core/a, -->",
			"empty-list",
		],
		[
			"an empty entry at the start",
			"text <!-- lint-ignore ,core/a -->",
			"empty-list",
		],
		[
			"a rule without a namespace",
			"text <!-- lint-ignore core -->",
			"invalid-rule",
		],
		[
			"an upper-case namespace",
			"text <!-- lint-ignore Core/x -->",
			"invalid-rule",
		],
		[
			"an instance on a core rule",
			"text <!-- lint-ignore core/x:y -->",
			"invalid-rule",
		],
		[
			"an empty instance",
			"text <!-- lint-ignore acme:style/ -->",
			"invalid-rule",
		],
		[
			"text after the rules",
			"text <!-- lint-ignore core/a junk -->",
			"trailing-text",
		],
		[
			"a reason without quotes",
			"text <!-- lint-ignore core/a reason=x -->",
			"trailing-text",
		],
		[
			"a quote where the reason starts",
			'text <!-- lint-ignore core/a "x" -->',
			"trailing-text",
		],
		[
			"text after the reason",
			'text <!-- lint-ignore core/a reason="x" junk -->',
			"trailing-text",
		],
		[
			"a reason that is not closed",
			'text <!-- lint-ignore core/a reason="abc -->',
			"unterminated-quote",
		],
		[
			"a backslash at the end of an unclosed reason",
			'text <!-- lint-ignore core/a reason="a\\-->',
			"unterminated-quote",
		],
		[
			"an unknown escape",
			'text <!-- lint-ignore core/a reason="a\\nb" -->',
			"bad-escape",
		],
		[
			"a reason over the limit",
			`text <!-- lint-ignore core/a reason="${LONG}x" -->`,
			"reason-too-long",
		],
		[
			"a reason with a line break",
			'text <!-- lint-ignore core/a reason="x\ny" -->',
			"reason-line-break",
		],
	])("fails closed on %s", (_name, text, problem) => {
		expect(problemOf(text)).toBe(problem);
	});

	it("counts the reason limit in characters, not UTF-16 units", () => {
		const emoji = "😀".repeat(REASON_LIMIT);
		expect(
			onlyRead(`text <!-- lint-ignore core/a reason="${emoji}" -->`),
		).toEqual({
			ok: true,
			items: [{ rule: "core/a", reason: emoji }],
		});
	});

	it("reads the body of a comment directly", () => {
		expect(readInstanceComment("<!-- lint-ignore core/a -->")).toEqual({
			ok: true,
			items: [{ rule: "core/a" }],
		});
		expect(readInstanceComment("<!-- note -->")).toEqual({
			ok: false,
			problem: "bare",
		});
		expect(readInstanceComment("lint-ignore core/a")).toEqual({
			ok: false,
			problem: "bare",
		});
		expect(readYamlComment(' lint-ignore core/a reason="x"')).toEqual({
			ok: true,
			items: [{ rule: "core/a", reason: "x" }],
		});
		expect(readYamlComment("note")).toEqual({ ok: false, problem: "bare" });
	});

	it("recognises the start of a suppression comment and nothing else", () => {
		expect(isSuppressionHtml("<!-- lint-ignore core/a -->")).toBe(true);
		expect(isSuppressionHtml("<!--lint-ignore core/a-->")).toBe(true);
		expect(isSuppressionHtml("<!-- lint-ignore-more -->")).toBe(false);
		expect(isSuppressionHtml("<!-- note -->")).toBe(false);
		expect(
			isSuppressionNode({ type: "text", value: "<!-- lint-ignore -->" }),
		).toBe(false);
		expect(
			isSuppressionNode({ type: "html", value: "<!-- lint-ignore -->" }),
		).toBe(true);
	});

	it("reads several comments at the end of one line, each with its own reason", () => {
		expect(
			summary(
				'- Item <!-- lint-ignore core/a --> <!-- lint-ignore core/b reason="x" -->',
			),
		).toEqual([
			{
				form: "instance",
				line: 1,
				node: "paragraph",
				read: { ok: true, items: [{ rule: "core/a" }] },
			},
			{
				form: "instance",
				line: 1,
				node: "paragraph",
				read: { ok: true, items: [{ rule: "core/b", reason: "x" }] },
			},
		]);
	});

	it("counts the line of a comment in a multi-line paragraph", () => {
		expect(summary("first line\nsecond <!-- lint-ignore core/a -->")).toEqual([
			{
				form: "instance",
				line: 2,
				node: "paragraph",
				read: { ok: true, items: [{ rule: "core/a" }] },
			},
		]);
	});

	it("reads a comment at the end of a heading, a list item and a table cell", () => {
		expect(summary("## Title <!-- lint-ignore core/a -->")).toEqual([
			{
				form: "instance",
				line: 1,
				node: "heading",
				read: { ok: true, items: [{ rule: "core/a" }] },
			},
		]);
		expect(summary("- Item <!-- lint-ignore core/a -->")).toEqual([
			{
				form: "instance",
				line: 1,
				node: "paragraph",
				read: { ok: true, items: [{ rule: "core/a" }] },
			},
		]);
		expect(
			summary("| a | b <!-- lint-ignore core/a --> |\n| - | - |\n| 1 | 2 |"),
		).toEqual([
			{
				form: "instance",
				line: 1,
				node: "tableCell",
				read: { ok: true, items: [{ rule: "core/a" }] },
			},
		]);
	});

	it.each([
		["on a line of its own", "<!-- lint-ignore core/a -->\n\ntext"],
		["followed by text on its line", "a <!-- lint-ignore core/a --> tail"],
		[
			"followed by another kind of comment",
			"a <!-- lint-ignore core/a --> <!-- note -->",
		],
		[
			"after an element with no text before it",
			"a<span><!-- lint-ignore core/a --></span>",
		],
		[
			"in a table cell before the last one",
			"| a <!-- lint-ignore core/a --> | b |\n| - | - |",
		],
		["in a list item with no text before it", "- <!-- lint-ignore core/a -->"],
	])(
		"reports a comment that is not at the end of a line with text: %s",
		(_name, text) => {
			expect(problemOf(text)).toBe("placement");
		},
	);

	it("keeps a comment after a hard break as a misplaced comment", () => {
		// A break ends the line before the comment, so the comment has no text before it on its line.
		const tree = parse("a  \nb") as unknown as Root;
		const paragraph = tree.children[0] as unknown as { children: unknown[] };
		const source = "a  \n<!-- lint-ignore core/a -->";
		paragraph.children = [
			{ type: "text", value: "a" },
			{
				type: "break",
				position: {
					start: { line: 1, column: 2, offset: 1 },
					end: { line: 2, column: 1, offset: 4 },
				},
			},
			{
				type: "html",
				value: "<!-- lint-ignore core/a -->",
				position: {
					start: { line: 2, column: 1, offset: 4 },
					end: { line: 2, column: 28, offset: 31 },
				},
			},
		];
		const records = readSuppressions(tree, source);
		expect(records.map((record) => record.read)).toEqual([
			{ ok: false, problem: "placement" },
		]);
	});

	it("keeps a comment before text on the same line in a line whose text has a newline before it", () => {
		// The text before the comment ends with a line break, so the comment starts its own line.
		const tree = parse("a\nb") as unknown as Root;
		const paragraph = tree.children[0] as unknown as { children: unknown[] };
		const source = "a\n<span><!-- lint-ignore core/a --></span>";
		paragraph.children = [
			{ type: "text", value: "a\n" },
			{
				type: "html",
				value: "<span>",
				position: {
					start: { line: 2, column: 1, offset: 2 },
					end: { line: 2, column: 7, offset: 8 },
				},
			},
			{
				type: "html",
				value: "<!-- lint-ignore core/a -->",
				position: {
					start: { line: 2, column: 7, offset: 8 },
					end: { line: 2, column: 34, offset: 35 },
				},
			},
		];
		const records = readSuppressions(tree, source);
		expect(records.map((record) => record.read)).toEqual([
			{ ok: false, problem: "placement" },
		]);
	});

	it("reads a comment in the body of a block, with the line of the body", () => {
		expect(
			summary("```flowchart\nstart <!-- lint-ignore core/a -->\n```"),
		).toEqual([
			{
				form: "instance",
				line: 2,
				node: "paragraph",
				read: { ok: true, items: [{ rule: "core/a" }] },
			},
		]);
	});

	it("reads no comment in a raw body or in code", () => {
		expect(read("```diagram\n<!-- lint-ignore core/a -->\n```")).toEqual([]);
		expect(read("```\n<!-- lint-ignore core/a -->\n```")).toEqual([]);
		expect(read("`text <!-- lint-ignore core/a -->`")).toEqual([]);
	});

	it("ignores comments of other kinds", () => {
		expect(read("text <!-- note --> and <!-- another -->")).toEqual([]);
	});
});

describe("scope attributes (form b)", () => {
	it.each([
		[
			"a heading",
			'## Guest round {lint-ignore=core/unresolved-mention,core/proposer-absent reason="guests have no handles"}',
			{ form: "scope", line: 1, node: "heading" },
			{
				ok: true,
				items: [
					{ rule: "core/unresolved-mention", reason: "guests have no handles" },
					{ rule: "core/proposer-absent", reason: "guests have no handles" },
				],
			},
		],
		[
			"a list item with a quoted rule",
			'- Photos {lint-ignore="core/image-alt"}',
			{ form: "scope", line: 1, node: "listItem" },
			{ ok: true, items: [{ rule: "core/image-alt" }] },
		],
		[
			"a task line among other attributes",
			'- [ ] Prepare {#T-31 lint-ignore=core/unknown-id reason="carried over" internal}',
			{ form: "scope", line: 1, node: "listItem" },
			{
				ok: true,
				items: [{ rule: "core/unknown-id", reason: "carried over" }],
			},
		],
	])("reads the attribute on %s", (_name, text, where, read) => {
		expect(summary(text)).toEqual([{ ...where, read }]);
	});

	it.each([
		["an empty quoted list", '## Head {lint-ignore=""}', "empty-list"],
		["an empty entry", "## Head {lint-ignore=core/a,}", "empty-list"],
		["a bare flag", "## Head {lint-ignore}", "bare"],
		["a reason without rules", '## Head {reason="x"}', "bare"],
		[
			"a rule without a namespace",
			"## Head {lint-ignore=core}",
			"invalid-rule",
		],
		[
			"a reason over the limit",
			`## Head {lint-ignore=core/a reason="${LONG}x"}`,
			"reason-too-long",
		],
	])("fails closed on %s", (_name, text, problem) => {
		expect(problemOf(text)).toBe(problem);
	});

	it("reads no scope for a line without the attributes", () => {
		expect(read("## Plain heading\n\n- plain item {#T-1}")).toEqual([]);
	});

	it("reads the attributes directly", () => {
		expect(readScopeAttributes(undefined)).toBeUndefined();
		expect(readScopeAttributes({ values: {}, flags: [] })).toBeUndefined();
		expect(
			readScopeAttributes({ values: { "lint-ignore": "core/a" }, flags: [] }),
		).toEqual({
			ok: true,
			items: [{ rule: "core/a" }],
		});
	});
});

describe("front-matter keys (form c)", () => {
	const block = (front: string) =>
		`\`\`\`flowchart\n---\n${front}\n---\nstart -> draft\n\`\`\``;

	it("reads the entries, each with its own reason", () => {
		const text = block(
			[
				"lint-ignore:",
				"  - rule: acme:flow/unreachable-node",
				"    reason: drawn on purpose",
				"  - rule: core/unknown-key",
			].join("\n"),
		);
		expect(summary(text)).toEqual([
			{
				form: "key",
				line: 3,
				node: "block",
				read: {
					ok: true,
					items: [
						{ rule: "acme:flow/unreachable-node", reason: "drawn on purpose" },
						{ rule: "core/unknown-key" },
					],
				},
			},
		]);
	});

	it.each([
		["a scalar", "lint-ignore: core/a", "key-shape"],
		["an empty list", "lint-ignore: []", "empty-list"],
		["an entry that is not a mapping", "lint-ignore:\n  - core/a", "key-shape"],
		[
			"an entry with an unknown field",
			"lint-ignore:\n  - rule: core/a\n    extra: 1",
			"key-shape",
		],
		["an entry without a rule", "lint-ignore:\n  - reason: x", "key-shape"],
		[
			"a reason that is not text",
			"lint-ignore:\n  - rule: core/a\n    reason: 3",
			"key-shape",
		],
		[
			"a rule without a namespace",
			"lint-ignore:\n  - rule: core",
			"invalid-rule",
		],
		[
			"a reason with a line break",
			'lint-ignore:\n  - rule: core/a\n    reason: "x\\ny"',
			"reason-line-break",
		],
		[
			"a reason over the limit",
			`lint-ignore:\n  - rule: core/a\n    reason: ${LONG}x`,
			"reason-too-long",
		],
	])("fails closed on %s", (_name, front, problem) => {
		expect(problemOf(block(front))).toBe(problem);
	});

	it("takes the key out of the data and keeps it in the YAML document", () => {
		const text = block("date: 2026-11-14\nlint-ignore:\n  - rule: core/a");
		const tree = parse(text, registry.parseOptions) as unknown as Root;
		const [node] = tree.children as unknown as {
			frontMatter: { data: unknown; document: { has(key: string): boolean } };
		}[];
		expect(node?.frontMatter.data).toEqual({ date: "2026-11-14" });
		expect(node?.frontMatter.document.has("lint-ignore")).toBe(true);
		expect(serialize(tree, registry, { source: text })).toBe(`${text}\n`);
	});

	it("gives a line of the front matter's YAML its absolute line", () => {
		const text = [
			"Opening text.",
			"",
			"```flowchart",
			"---",
			'date: 2026-11-14   # lint-ignore core/unknown-key reason="after the call"',
			"---",
			"start",
			"```",
		].join("\n");
		expect(summary(text)).toEqual([
			{
				form: "instance",
				line: 5,
				node: "block",
				read: {
					ok: true,
					items: [{ rule: "core/unknown-key", reason: "after the call" }],
				},
			},
		]);
	});

	it("reads no suppression from a front matter that does not read", () => {
		expect(read(block("lint-ignore: []\n  - broken: ["))).toEqual([]);
		expect(read("```flowchart\n---\nlint-ignore: []\n```")).toEqual([]);
	});

	it("reads a block without front matter as having no suppressions", () => {
		expect(read("```flowchart\nstart -> draft\n```")).toEqual([]);
	});

	it("takes the key out of the data directly", () => {
		expect(withoutSuppressionKey(["a"])).toEqual(["a"]);
		expect(withoutSuppressionKey({ date: "2026-11-14" })).toEqual({
			date: "2026-11-14",
		});
		expect(withoutSuppressionKey({ "lint-ignore": [], date: "x" })).toEqual({
			date: "x",
		});
		expect(withoutSuppressionKey(null)).toBeNull();
	});

	it("reads the key directly", () => {
		expect(readKey([{ rule: "core/a", reason: "r" }])).toEqual({
			ok: true,
			items: [{ rule: "core/a", reason: "r" }],
		});
		expect(readKey("core/a")).toEqual({ ok: false, problem: "key-shape" });
	});
});

describe("the protocol's front matter", () => {
	it("reads a YAML comment at the end of a line", () => {
		expect(
			summary(
				'---\ndate: 2026-11-14   # lint-ignore core/unknown-key reason="x"\n---\n\ntext\n',
			),
		).toEqual([
			{
				form: "instance",
				line: 2,
				node: "yaml",
				read: { ok: true, items: [{ rule: "core/unknown-key", reason: "x" }] },
			},
		]);
	});

	it("reports a YAML comment of its own line as misplaced", () => {
		expect(summary("---\n# lint-ignore core/x\ntitle: T\n---\n")).toEqual([
			{
				form: "instance",
				line: 3,
				node: "yaml",
				read: { ok: false, problem: "placement" },
			},
		]);
	});

	it("reports a YAML comment that fails the grammar", () => {
		expect(problemOf("---\ndate: 2026-11-14   # lint-ignore\n---\n")).toBe(
			"bare",
		);
	});

	it("reads an ordinary YAML comment as nothing", () => {
		expect(read("---\ndate: 2026-11-14   # just a note\n---\n")).toEqual([]);
	});

	it("reports the key in its own front matter as reserved", () => {
		expect(summary("---\nlint-ignore:\n  - rule: core/a\n---\n")).toEqual([
			{
				form: "key",
				line: 2,
				node: "yaml",
				read: { ok: false, problem: "reserved-key" },
			},
		]);
	});

	it("reports a comment above the first line of the front matter as misplaced", () => {
		expect(summary("---\n# lint-ignore core/x\n- a\n---\n")).toEqual([
			{
				form: "instance",
				line: 3,
				node: "yaml",
				read: { ok: false, problem: "placement" },
			},
		]);
	});

	it("reads no suppression from an empty front matter", () => {
		expect(read("---\n---\n\ntext\n")).toEqual([]);
	});

	it("reads no suppression from a front matter that is not a mapping or does not parse", () => {
		expect(read("---\n- a\n---\n")).toEqual([]);
		expect(read('---\ntitle: T\nk: "unterminated\n---\n')).toEqual([]);
	});

	it("reads a comment at the end of a key line above a block list as that key's comment", () => {
		expect(
			summary("---\nattendees:   # lint-ignore core/z\n  - a\n---\n"),
		).toEqual([
			{
				form: "instance",
				line: 2,
				node: "yaml",
				read: { ok: true, items: [{ rule: "core/z" }] },
			},
		]);
	});

	it("reports a comment of its own line above a block list as misplaced", () => {
		expect(
			summary("---\nattendees:\n  # lint-ignore core/z\n  - a\n---\n"),
		).toEqual([
			{
				form: "instance",
				line: 4,
				node: "yaml",
				read: { ok: false, problem: "placement" },
			},
		]);
	});
});

describe("the tree is changed by no suppression", () => {
	it("keeps a suppression comment in its line and out of the text", () => {
		const text =
			"Heading {#H-1}\n\n- [ ] Call {#T-1} <!-- lint-ignore core/a -->\n";
		const tree = parse(text, registry.parseOptions) as unknown as Root;
		const list = tree.children[1] as unknown as {
			children: { children: { children: { type: string }[] }[] }[];
		};
		const paragraph = list.children[0]?.children[0];
		expect(paragraph?.children.map((child) => child.type)).toEqual([
			"text",
			"html",
		]);
	});

	it("titles and public text do not carry a comment", () => {
		const tree = parse(
			"## Title <!-- lint-ignore core/a -->",
			registry.parseOptions,
		) as unknown as Root;
		expect(publicTitleOf(tree.children[0] as never)).toBe("Title");
	});

	it("keeps the list of a list item with a suppression as one list", () => {
		const text =
			"- one <!-- lint-ignore core/a -->\n- two <!-- lint-ignore core/b -->\n- three\n";
		const tree = parse(text, registry.parseOptions) as unknown as Root;
		const list = tree.children[0] as unknown as {
			type: string;
			children: unknown[];
		};
		expect(tree.children).toHaveLength(1);
		expect(list.type).toBe("list");
		expect(list.children).toHaveLength(3);
	});
});

describe("serialisation of suppressions", () => {
	it.each([
		"The board visited the new office. ![](office.jpg) <!-- lint-ignore core/image-alt -->\n",
		'- [ ] Call Maxi {#T-31} <!-- lint-ignore core/unresolved-mention reason="external contact" -->\n',
		'## Guest round {lint-ignore=core/a,core/b reason="guests"}\n\n- Photos {lint-ignore=core/image-alt}\n',
		"a <!-- lint-ignore core/a --> <!-- lint-ignore core/b -->\nb\n",
		"| a | b <!-- lint-ignore core/y --> |\n| - | - |\n| 1 | 2 |\n",
		"```flowchart\n---\nlint-ignore:\n  - rule: acme:flow/unreachable-node\n    reason: drawn on purpose\n---\nstart -> draft\n```\n",
		'---\ntitle: T\ndate: 2026-11-14   # lint-ignore core/unknown-key reason="x"\n---\n\ntext\n',
	])("returns a text with suppressions unchanged: %j", (text) => {
		expect(roundTrip(text)).toBe(text);
	});

	it("writes a space before a comment that follows a word directly", () => {
		expect(canonical("a<!-- lint-ignore core/a -->\n")).toBe(
			"a <!-- lint-ignore core/a -->\n",
		);
	});

	it("writes a block before the comments at the end of its line", () => {
		expect(canonical("- [ ] Call {#T-31} <!-- lint-ignore core/a -->\n")).toBe(
			"- [ ] Call {#T-31} <!-- lint-ignore core/a -->\n",
		);
		expect(canonical("## Title {#h-1} <!-- lint-ignore core/a -->\n")).toBe(
			"## Title {#h-1} <!-- lint-ignore core/a -->\n",
		);
	});

	it("writes a block when the comment is the only content besides the block", () => {
		expect(canonical("## {#h-1} <!-- lint-ignore core/a -->\n")).toBe(
			"## {#h-1} <!-- lint-ignore core/a -->\n",
		);
	});

	it("keeps an escape before a brace group that is followed by a comment", () => {
		expect(canonical("## Use \\{x} <!-- lint-ignore core/a -->\n")).toBe(
			"## Use \\{x} <!-- lint-ignore core/a -->\n",
		);
	});

	it("keeps the blank between two comments and a task marker before a comment", () => {
		expect(
			canonical(
				"- [ ] <!-- lint-ignore core/a --> <!-- lint-ignore core/b -->\n",
			),
		).toBe("- [ ] <!-- lint-ignore core/a --> <!-- lint-ignore core/b -->\n");
	});

	it("writes a comment that is not preceded by text in a rewritten line unchanged", () => {
		expect(canonical("<!-- lint-ignore core/a -->\n\ntext\n")).toBe(
			"<!-- lint-ignore core/a -->\n\ntext\n",
		);
	});

	it("does not write a space after a line break", () => {
		const tree = parse("a\nb") as unknown as Root;
		const paragraph = tree.children[0] as unknown as { children: unknown[] };
		paragraph.children = [
			{ type: "text", value: "a" },
			{ type: "break" },
			{ type: "html", value: "<!-- lint-ignore core/a -->" },
		];
		const spaced = spaceSuppressionComments(tree) as unknown as {
			children: { children: unknown[] }[];
		};
		expect(
			spaced.children[0]?.children.map(
				(child) => (child as { type: string }).type,
			),
		).toEqual(["text", "break", "html"]);
	});

	it("writes a block after a line's own comments only when it has content before them", () => {
		expect(canonical("- Item <!-- lint-ignore core/a -->\n")).toBe(
			"- Item <!-- lint-ignore core/a -->\n",
		);
	});

	it("edits the trailing block of a line that follows a comment, not the comment", () => {
		expect(canonical("## Title {#h-1}<!-- lint-ignore core/a -->\n")).toBe(
			"## Title {#h-1} <!-- lint-ignore core/a -->\n",
		);
	});

	it("reads a trailing block before a comment in a later paragraph of a list item", () => {
		const text =
			"- item\n\n  text {internal title=} <!-- lint-ignore core/a -->\n";
		const tree = parse(text, registry.parseOptions) as unknown as Root;
		const list = tree.children[0] as unknown as {
			children: { malformed?: { internal: boolean } }[];
		};
		expect(list.children[0]?.malformed?.internal).toBe(true);
	});

	it("reads a list item's status and block in a task line followed by a comment", () => {
		const text =
			"- [ ] Call {#T-31 due=2026-12-12} <!-- lint-ignore core/a -->\n";
		const tree = parse(text, registry.parseOptions) as unknown as Root;
		const list = tree.children[0] as unknown as {
			children: { attributes: unknown }[];
		};
		const item = list.children[0]?.attributes;
		expect(item).toEqual({
			id: "T-31",
			values: { due: "2026-12-12" },
			flags: [],
		});
	});

	it("finds the content of a line before its trailing comments", () => {
		expect(lastContent([])).toBeUndefined();
		expect(
			commentRunStart([
				{ type: "text", value: "a" },
				{ type: "text", value: " " },
			]),
		).toBe(1);
	});
});

describe("properties", () => {
	const word = fc.stringMatching(/^[a-z]{1,8}$/);
	const reason = fc.stringMatching(/^[a-z ,.]{0,40}$/);
	const rule = fc.constantFrom(
		"core/a",
		"core/image-alt",
		"acme:style/phrase:asap",
	);
	const comment = fc
		.tuple(rule, fc.option(reason, { nil: undefined }))
		.map(([id, text]) =>
			text === undefined
				? `<!-- lint-ignore ${id} -->`
				: `<!-- lint-ignore ${id} reason="${text}" -->`,
		);

	it("a line with its suppression comments round-trips, and its canonical text is stable", async () => {
		await fc.assert(
			fc.property(
				word,
				fc.option(fc.constant(" {#T-1}"), { nil: "" }),
				fc.array(comment, { minLength: 1, maxLength: 3 }),
				fc.boolean(),
				(sentence, block, comments, listItem) => {
					const line = `${listItem ? "- " : ""}${sentence}${block}${comments.map((c) => ` ${c}`).join("")}\n`;
					expect(
						serialize(parse(line, registry.parseOptions), registry, {
							source: line,
						}),
					).toBe(line);
					const once = canonical(line);
					expect(canonical(once)).toBe(once);
					const records = read(line);
					expect(records).toHaveLength(comments.length);
					expect(records.every((record) => record.read.ok)).toBe(true);
				},
			),
		);
	});

	it("a suppression never changes the parsed structure", async () => {
		await fc.assert(
			fc.property(
				fc.array(word, { minLength: 1, maxLength: 4 }),
				fc.array(fc.boolean(), { minLength: 4, maxLength: 4 }),
				(words, marked) => {
					const plain = words.map((text) => `- ${text}`).join("\n");
					const withComments = words
						.map((text, index) =>
							marked[index] === true
								? `- ${text} <!-- lint-ignore core/a -->`
								: `- ${text}`,
						)
						.join("\n");
					const shape = (text: string) => {
						const list = parse(text, registry.parseOptions)
							.children[0] as unknown as { children: unknown[] };
						return {
							blocks: parse(text, registry.parseOptions).children.length,
							items: list.children.length,
						};
					};
					expect(shape(withComments)).toEqual(shape(plain));
				},
			),
		);
	});

	it("reading any text with suppression fragments never throws", async () => {
		const fragment = fc.constantFrom(
			"<!--",
			"-->",
			" lint-ignore ",
			"lint-ignore",
			"core/a",
			"acme:x/y:z",
			",",
			"=",
			'"',
			"\\",
			" reason=",
			"{",
			"}",
			"#",
			"\n",
			" ",
			"text",
			"## ",
			"- ",
			"| ",
			"```",
			"---\n",
			"internal",
		);
		await fc.assert(
			fc.property(fc.array(fragment, { maxLength: 30 }), (parts) => {
				const text = parts.join("");
				for (const record of read(text)) {
					expect(
						record.read.ok || typeof record.read.problem === "string",
					).toBe(true);
				}
			}),
			{ numRuns: 400 },
		);
	});
});

describe("the lint engine and suppression comments", () => {
	const context: LintContext = {
		locale: "en",
		timeZone: "UTC",
		directory: [],
		attendees: [],
		earlierOccurrences: [],
		attachments: [],
	};
	const options: LintOptions = { registry, context };

	it("does not read an image tag that a suppression comment's reason holds", () => {
		const text =
			'Look at the plan <!-- lint-ignore core/image-alt reason="<img src=plan.png>" -->\n';
		const diagnostics = lintRoot(
			parse(text, registry.parseOptions) as unknown as Root,
			text,
			options,
		);
		expect(diagnostics.map((diagnostic) => diagnostic.ruleId)).not.toContain(
			"core/image-alt",
		);
	});

	it("still reads an image tag that is text of the document", () => {
		const text = "Look at the plan <img src=plan.png>\n";
		const diagnostics = lintRoot(
			parse(text, registry.parseOptions) as unknown as Root,
			text,
			options,
		);
		expect(diagnostics.map((diagnostic) => diagnostic.ruleId)).toContain(
			"core/image-alt",
		);
	});
});

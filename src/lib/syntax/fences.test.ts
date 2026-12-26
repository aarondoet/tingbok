import type { SyntaxContribution } from "@tingbok/plugin-sdk";
import * as fc from "fast-check";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import type { Root } from "mdast";
import { combine, toRoot } from "./combine.ts";
import { parse, parseBlocks, type ParseOptions } from "./parse.ts";
import {
	type BlockNode,
	lintRawBody,
	plainTextOf,
	readFrontMatter,
	splitBlockContent,
	validateFrontMatter,
} from "./fences.ts";
import { createSyntaxRegistry, type Registration } from "./registry.ts";

const meeting = {
	lang: "meeting",
	bare: "yaml",
	body: "markdown",
	schema: v.object({
		date: v.optional(v.string()),
		location: v.optional(v.string()),
	}),
} satisfies SyntaxContribution;

const motion = {
	lang: "motion",
	bare: "markdown",
	body: "markdown",
	schema: v.object({ status: v.optional(v.string()) }),
} satisfies SyntaxContribution;

const flowchart = {
	lang: "flowchart",
	aliases: ["flow"],
	bare: "text",
	body: "text",
	schema: v.object({ subtitle: v.optional(v.string()) }),
	lintRules: [
		{
			id: "acme:flow/unreachable",
			level: "warn",
			check: () => [],
		},
	],
} satisfies SyntaxContribution;

const registrations: Registration[] = [
	{ pluginId: "core", contribution: meeting },
	{ pluginId: "core", contribution: motion },
	{ pluginId: "acme:flow", contribution: flowchart },
];

const table = createSyntaxRegistry(registrations).parseOptions.blocks;

function options(extra: Partial<ParseOptions> = {}): ParseOptions {
	return { blocks: table, ...extra };
}

/** The top-level nodes of a parse, with blocks and code kept as they are. */
function nodesOf(text: string, extra: Partial<ParseOptions> = {}) {
	return (parse(text, options(extra)) as Root).children as unknown as Record<
		string,
		unknown
	>[];
}

function onlyBlock(text: string): BlockNode {
	const nodes = nodesOf(text);
	expect(nodes).toHaveLength(1);
	expect(nodes[0]?.type).toBe("block");
	return nodes[0] as unknown as BlockNode;
}

describe("strict form", () => {
	it("reads front matter and a Markdown body", () => {
		const block = onlyBlock(
			"```motion\n---\nstatus: accepted\n---\nWe buy stuff\n```\n",
		);
		expect(block.lang).toBe("motion");
		expect(block.frontMatter.data).toEqual({ status: "accepted" });
		expect(block.frontMatter.error).toBeUndefined();
		expect(block.children).toEqual([
			expect.objectContaining({ type: "paragraph" }),
		]);
	});

	it("keeps the YAML text it was read from", () => {
		const block = onlyBlock("```motion\n---\nstatus: accepted\n---\nx\n```\n");
		expect(block.frontMatter.source).toBe("status: accepted\n");
	});

	it("is bodyless when nothing follows the closing line", () => {
		const block = onlyBlock("```meeting\n---\ndate: 2026-12-12\n---\n```\n");
		expect(block.children).toEqual([]);
		expect(block.frontMatter.data).toEqual({ date: "2026-12-12" });
	});

	it("reads empty front matter, which lets a body start with a horizontal rule", () => {
		const block = onlyBlock("```flowchart\n---\n---\n---\nbody\n```\n");
		expect(block.frontMatter.data).toEqual({});
		expect(block.body).toBe("---\nbody");
	});

	it("keeps CRLF line endings of the source", () => {
		const block = onlyBlock(
			"```flowchart\r\n---\r\nsubtitle: Draft\r\n---\r\na -> b\r\n```\r\n",
		);
		expect(block.frontMatter.data).toEqual({ subtitle: "Draft" });
		expect(block.body).toBe("a -> b");
	});

	it("is unclosed when no closing line follows, and keeps the rest as front matter", () => {
		const block = onlyBlock("```motion\n---\nstatus: open\n```\n");
		expect(block.frontMatter.error).toBe("the front matter is not closed");
		expect(block.frontMatter.source).toBe("status: open");
		expect(block.children).toEqual([]);
	});

	it("accepts tilde fences the same way", () => {
		const block = onlyBlock("~~~motion\n---\nstatus: open\n---\nx\n~~~\n");
		expect(block.frontMatter.data).toEqual({ status: "open" });
	});
});

describe("short form", () => {
	it("reads undelimited content as front matter for bare yaml", () => {
		const block = onlyBlock(
			"```meeting\ndate: 2026-12-12 18:00\nlocation: Room 2\n```\n",
		);
		expect(block.frontMatter.data).toEqual({
			date: "2026-12-12 18:00",
			location: "Room 2",
		});
		expect(block.children).toEqual([]);
	});

	it("reads undelimited content as a Markdown body for bare markdown", () => {
		const block = onlyBlock("```motion\nWe *buy* stuff\n```\n");
		expect(block.frontMatter.data).toEqual({});
		expect(block.children).toEqual([
			expect.objectContaining({ type: "paragraph" }),
		]);
	});

	it("reads undelimited content as a raw body for bare text", () => {
		const block = onlyBlock("```flow\na -> b: label\n```\n");
		expect(block.body).toBe("a -> b: label");
		expect(block.frontMatter.data).toEqual({});
	});

	it("reads a leading --- as strict form even in short form", () => {
		const block = onlyBlock("```flow\n---\nsubtitle: S\n---\nx\n```\n");
		expect(block.frontMatter.data).toEqual({ subtitle: "S" });
		expect(block.body).toBe("x");
	});

	it("reads a bare yaml block with a body only in strict form, so its body is not front matter", () => {
		const block = onlyBlock(
			"```meeting\n---\ndate: 2026-12-12\n---\nagenda text\n```\n",
		);
		expect(block.children).toEqual([
			expect.objectContaining({ type: "paragraph" }),
		]);
	});
});

describe("unregistered and not-a-block fences", () => {
	it.each([
		["an unknown language", "```unknown\nx\n```\n"],
		["a fence without an info string", "```\nx\n```\n"],
		["an info string with more than the type name", "```motion M-4\nx\n```\n"],
		["an indented code block", "    motion\n"],
		["a fence inside a block quote", "> ```flowchart\n> a -> b\n> ```\n"],
		[
			"a fence inside a list item",
			"- item\n\n  ```flowchart\n  a -> b\n  ```\n",
		],
	])("keeps %s as a code node", (_, text) => {
		const nodes = nodesOf(text);
		expect(nodes.every((node) => node.type !== "block")).toBe(true);
	});

	it("keeps the content of an unknown fence and its language", () => {
		const nodes = nodesOf("```unknown\nx\n```\n");
		expect(nodes[0]).toMatchObject({
			type: "code",
			lang: "unknown",
			value: "x",
		});
	});

	it("keeps the whole info string of an unknown fence with a type name in it", () => {
		const nodes = nodesOf("```motion M-4\nx\n```\n");
		expect(nodes[0]).toMatchObject({
			type: "code",
			lang: "motion",
			meta: "M-4",
		});
	});

	it("recognises an alias as the block type", () => {
		const block = onlyBlock("```flow\na -> b\n```\n");
		expect(block.lang).toBe("flow");
		expect(block.pluginId).toBe("acme:flow");
	});

	it("is code when no block table is given", () => {
		const nodes = nodesOf("```motion\nx\n```\n", { blocks: undefined });
		expect(nodes[0]).toMatchObject({ type: "code", lang: "motion" });
	});
});

describe("YAML front matter", () => {
	it.each([
		["a syntax error", "key: [unclosed"],
		["a list instead of a mapping", "- a\n- b"],
	])("keeps %s as an error on the block", (_, source) => {
		const result = readFrontMatter(source);
		expect(result.error).toBeDefined();
		expect(result.data).toEqual({});
	});

	it("reads an empty source as no data", () => {
		expect(readFrontMatter("")).toEqual({
			data: {},
			document: undefined,
			error: undefined,
		});
	});

	it("keeps the YAML Document so comments, order and quoting survive", () => {
		const source = "b: 2 # second\na: 'one'\n";
		const result = readFrontMatter(source);
		expect(result.data).toEqual({ b: 2, a: "one" });
		expect(result.document?.toString()).toBe(source);
	});
});

describe("splitting content", () => {
	it.each([
		["strict", "---\nk: v\n---\nbody", "yaml", "k: v\n", "body", 13],
		["empty strict", "---\n---\nbody", "markdown", "", "body", 8],
		["bare yaml", "k: v", "yaml", "k: v", "", 4],
		["bare markdown", "body", "markdown", "", "body", 0],
		["bare text", "a -> b", "text", "", "a -> b", 0],
		["empty markdown", "", "markdown", "", "", 0],
	] as const)("%s", (_, content, bare, source, body, bodyStart) => {
		const split = splitBlockContent(content, bare);
		expect(split.frontMatter.source).toBe(source);
		expect(split.body).toBe(body);
		expect(split.bodyStart).toBe(bodyStart);
	});
});

describe("schema validation", () => {
	const schema = v.object({ status: v.picklist(["open", "closed"]) });

	it("accepts data that the schema accepts", () => {
		expect(validateFrontMatter(schema, { status: "open" })).toEqual({
			ok: true,
		});
	});

	it("names the issues of data the schema rejects", () => {
		const result = validateFrontMatter(schema, { status: "maybe" });
		expect(result.ok).toBe(false);
		expect(result.ok ? [] : result.issues.length).toBe(1);
	});

	it("names the top-level fields whose values failed, once each, and none for an issue without a key", () => {
		const fields = v.object({
			status: v.picklist(["open", "closed"]),
			title: v.string(),
		});
		expect(
			validateFrontMatter(fields, { status: "maybe", title: 1 }),
		).toMatchObject({ ok: false, fields: ["status", "title"] });
		expect(validateFrontMatter(v.string(), 1)).toMatchObject({
			ok: false,
			fields: [],
		});
	});
});

describe("raw-text bodies", () => {
	it("keeps the body as one string with its source offset", () => {
		const text =
			"```flowchart\n---\nsubtitle: Flow\n---\nstart -> draft\n```\n";
		const block = onlyBlock(text);
		expect(block.body).toBe("start -> draft");
		expect(text.slice(block.bodyOffset, block.bodyOffset + 14)).toBe(
			"start -> draft",
		);
		expect(block.children).toBeUndefined();
	});

	it("does not read references, tags or mentions in the body", () => {
		const block = onlyBlock(
			"```flowchart\nstart -> draft: [[M-4]] #board @anna\n```\n",
		);
		expect(block.body).toBe("start -> draft: [[M-4]] #board @anna");
		expect(JSON.stringify(block)).not.toMatch(
			/"type":"(mention|tag|wikiLink)"/,
		);
	});

	it("never nests a Markdown structure in the body", () => {
		const block = onlyBlock("```flowchart\n# Heading\n- item\n```\n");
		expect(block.body).toBe("# Heading\n- item");
		expect(block.children).toBeUndefined();
	});

	it("reads a fence inside a raw body as part of the body when it is longer", () => {
		const block = onlyBlock("````flowchart\n```\ninner\n```\n````\n");
		expect(block.body).toBe("```\ninner\n```");
	});

	it("reads a fence of the same length inside a body as a closing line", () => {
		const nodes = nodesOf("```flowchart\nx\n```\nafter\n");
		expect(nodes.map((node) => node.type)).toEqual(["block", "paragraph"]);
	});

	it("keeps trailing whitespace", () => {
		const block = onlyBlock("```flowchart\na -> b   \n```\n");
		expect(block.body).toBe("a -> b   ");
	});

	it("is empty when nothing follows the front matter", () => {
		const block = onlyBlock("```flowchart\n---\nsubtitle: x\n---\n```\n");
		expect(block.body).toBe("");
	});

	it("gives the plain text of a body through bodyText, or verbatim", () => {
		const block = onlyBlock("```flowchart\na -> b\n```\n");
		expect(
			plainTextOf(block, { pluginId: "acme:flow", contribution: flowchart }),
		).toBe("a -> b");
		const withText = {
			...flowchart,
			bodyText: (body: string) => body.toUpperCase(),
		} satisfies SyntaxContribution;
		expect(
			plainTextOf(block, { pluginId: "acme:flow", contribution: withText }),
		).toBe("A -> B");
	});

	it("has no plain text for a Markdown body", () => {
		const block = onlyBlock("```motion\nx\n```\n");
		expect(plainTextOf(block, { pluginId: "core", contribution: motion })).toBe(
			undefined,
		);
	});

	it("round-trips any body byte for byte and yields no references, tags or nested nodes", async () => {
		const lines = [
			"",
			"---",
			"k: v",
			"@anna",
			"[[M-4]]",
			"#board",
			"```",
			"``` x",
			"***",
			"- item",
			"## heading",
			"  indented",
			"\ttab",
			"[ref]: https://example.com",
			"a -> b ",
		];
		await fc.assert(
			fc.property(
				fc.array(fc.constantFrom(...lines), { maxLength: 8 }),
				(body) => {
					const text =
						"````flowchart\n---\n---\n" + body.join("\n") + "\n````\n";
					const nodes = nodesOf(text);
					expect(nodes).toHaveLength(1);
					const block = nodes[0] as unknown as BlockNode;
					expect(block.type).toBe("block");
					expect(block.body).toBe(body.join("\n"));
					expect(block.children).toBeUndefined();
					expect(JSON.stringify(nodes)).not.toMatch(
						/"type":"(mention|tag|wikiLink|definition|linkReference)"/,
					);
				},
			),
		);
	});
});

describe("lintBody diagnostics", () => {
	const checked = {
		...flowchart,
		lintBody: (body: string) => {
			const at = body.indexOf("draft");
			return at === -1
				? []
				: [
						{
							ruleId: "acme:flow/unreachable",
							anchor: {
								startLine: 1,
								endLine: 1,
								offsets: { start: at, end: at + 5 },
							},
							message: { key: "x", inputs: {} },
						},
					];
		},
	} satisfies SyntaxContribution;
	const reg = { pluginId: "acme:flow", contribution: checked };
	const context = { locale: "en", timeZone: "UTC" };

	it("maps the offsets of the body to offsets and lines of the document", () => {
		const text = "# Title\n\n```flowchart\nstart -> draft\n```\n";
		const block = onlyBlock(text.slice(text.indexOf("```flowchart")));
		const shifted = parse(text, options()) as Root;
		const found = (shifted.children as unknown as { type: string }[]).find(
			(node) => node.type === "block",
		) as unknown as BlockNode;
		const diagnostics = lintRawBody(found, reg, text, context);
		expect(block.lang).toBe("flowchart");
		expect(diagnostics).toEqual([
			expect.objectContaining({
				ruleId: "acme:flow/unreachable",
				level: "warn",
				anchor: expect.objectContaining({
					startLine: 4,
					endLine: 4,
					offsets: {
						start: text.indexOf("draft"),
						end: text.indexOf("draft") + 5,
					},
				}),
			}),
		]);
	});

	it("reports a throwing hook as a critical lint-crashed diagnostic that names the plugin", () => {
		const thrower = {
			...flowchart,
			lintBody: () => {
				throw new Error("boom");
			},
		} satisfies SyntaxContribution;
		const text = "```flowchart\nx\n```\n";
		const block = onlyBlock(text);
		const diagnostics = lintRawBody(
			block,
			{ pluginId: "acme:flow", contribution: thrower },
			text,
			context,
		);
		expect(diagnostics).toEqual([
			expect.objectContaining({
				ruleId: "core/lint-crashed",
				level: "critical",
				message: {
					key: "diagnostic_lint_crashed",
					inputs: { plugin: "acme:flow", check: "lintBody" },
				},
			}),
		]);
	});

	it("reports a diagnostic for an undeclared rule as lint-crashed and drops the others", () => {
		const wrong = {
			...flowchart,
			lintBody: () => [
				{
					ruleId: "acme:flow/undeclared",
					anchor: { startLine: 1, endLine: 1, offsets: { start: 0, end: 1 } },
					message: { key: "x", inputs: {} },
				},
			],
		} satisfies SyntaxContribution;
		const text = "```flowchart\nx\n```\n";
		const diagnostics = lintRawBody(
			onlyBlock(text),
			{ pluginId: "acme:flow", contribution: wrong },
			text,
			context,
		);
		expect(diagnostics).toEqual([
			expect.objectContaining({
				ruleId: "core/lint-crashed",
				level: "critical",
			}),
		]);
	});

	it("reports an offset outside the body as lint-crashed", () => {
		const outside = {
			...flowchart,
			lintBody: () => [
				{
					ruleId: "acme:flow/unreachable",
					anchor: { startLine: 1, endLine: 1, offsets: { start: 0, end: 999 } },
					message: { key: "x", inputs: {} },
				},
			],
		} satisfies SyntaxContribution;
		const text = "```flowchart\nx\n```\n";
		const diagnostics = lintRawBody(
			onlyBlock(text),
			{ pluginId: "acme:flow", contribution: outside },
			text,
			context,
		);
		expect(diagnostics).toEqual([
			expect.objectContaining({ ruleId: "core/lint-crashed" }),
		]);
	});

	it("has no diagnostics without a lintBody hook", () => {
		const text = "```flowchart\nx\n```\n";
		expect(
			lintRawBody(
				onlyBlock(text),
				{ pluginId: "acme:flow", contribution: flowchart },
				text,
				context,
			),
		).toEqual([]);
	});
});

describe("split parsing", () => {
	it("gives the same tree when a document is parsed block by block", () => {
		const doc = [
			"---",
			"date: 2026-12-12",
			"---",
			"",
			"## Item one",
			"",
			"```flowchart",
			"---",
			"subtitle: A",
			"---",
			"a -> b [[M-4]]",
			"```",
			"",
			"See [ref][x] and the flow:",
			"",
			"```motion",
			"*yes* [x]",
			"```",
			"",
			"## Item two",
			"",
			"```meeting",
			"date: 2026-12-13",
			"```",
			"",
			"[x]: https://example.com",
			"",
		].join("\n");
		const split = parseBlocks(doc, { blocks: table });
		expect(toRoot(combine(split))).toEqual(parse(doc, options()));
	});

	it("moves the body offsets of blocks to the document", () => {
		const doc = "## One\n\n```flowchart\nx -> y\n```\n";
		const split = parseBlocks(doc, { blocks: table });
		const root = toRoot(combine(split));
		const block = (root.children as unknown as { type: string }[]).find(
			(node) => node.type === "block",
		) as unknown as BlockNode;
		expect(doc.slice(block.bodyOffset, block.bodyOffset + 6)).toBe("x -> y");
	});
});

describe("fence shapes", () => {
	const plain = {
		lang: "plain",
		schema: v.object({}),
	} satisfies SyntaxContribution;

	it("reads a type without bare or body as a Markdown body", () => {
		const table = createSyntaxRegistry([
			{ pluginId: "core", contribution: plain },
		]).parseOptions.blocks;
		const nodes = (
			parse("```plain\nSome *text*\n```\n", { blocks: table }) as Root
		).children as unknown as Record<string, unknown>[];
		expect(nodes[0]).toMatchObject({
			type: "block",
			children: [expect.objectContaining({ type: "paragraph" })],
		});
	});

	it("reads a fence at the very end of the text, with no line ending after it", () => {
		const text = "```flowchart";
		const block = onlyBlock(text);
		expect(block.body).toBe("");
		expect(block.bodyOffset).toBe(text.length);
	});

	it("reads a block nested in a Markdown body with the offsets of the document", () => {
		const text = "````motion\n```flowchart\na -> b\n```\n````\n";
		const outer = onlyBlock(text);
		const inner = outer.children?.[0] as unknown as BlockNode;
		expect(inner.type).toBe("block");
		expect(text.slice(inner.bodyOffset, inner.bodyOffset + 6)).toBe("a -> b");
		expect(inner.position.start.offset).toBe(text.indexOf("```flowchart"));
	});

	it("reads front matter that holds only a comment as empty", () => {
		const block = onlyBlock("```meeting\n# only a comment\n```\n");
		expect(block.frontMatter.data).toEqual({});
		expect(block.frontMatter.error).toBeUndefined();
	});
});

describe("lintBody rules and offsets", () => {
	const context = { locale: "en", timeZone: "UTC" };
	const text = "```flowchart\nstart -> draft\n```\n";

	function reportOne(
		ruleId: string,
		start: number,
		end: number,
		rules = flowchart.lintRules,
	) {
		const contribution = {
			...flowchart,
			lintRules: rules,
			lintBody: () => [
				{
					ruleId,
					anchor: { startLine: 1, endLine: 1, offsets: { start, end } },
					message: { key: "x", inputs: {} },
				},
			],
		} satisfies SyntaxContribution;
		return lintRawBody(
			onlyBlock(text),
			{ pluginId: "acme:flow", contribution },
			text,
			context,
		);
	}

	const phrase = [
		{ id: "acme:flow/phrase", level: "info", instances: "dynamic" },
	] as const;

	it("has no diagnostics for a Markdown body", () => {
		const markdown = onlyBlock("```motion\nx\n```\n");
		expect(
			lintRawBody(
				markdown,
				{ pluginId: "core", contribution: { ...motion, lintBody: () => [] } },
				"```motion\nx\n```\n",
				context,
			),
		).toEqual([]);
	});

	it.each([
		["a rule the plugin did not declare", "acme:flow/undeclared", undefined],
		["a malformed rule ID", "not a rule id", undefined],
		["an instance of a static rule", "acme:flow/unreachable:x", undefined],
		["an instance of an undeclared rule", "acme:flow/nope:x", phrase],
	])("makes %s a lint-crashed diagnostic", (_, ruleId, rules) => {
		const found = reportOne(ruleId, 0, 1, rules as never);
		expect(found).toEqual([
			expect.objectContaining({
				ruleId: "core/lint-crashed",
				level: "critical",
			}),
		]);
	});

	it("keeps the instance of a dynamic rule and takes its declared level", () => {
		const found = reportOne("acme:flow/phrase:asap", 0, 5, phrase as never);
		expect(found).toEqual([
			expect.objectContaining({
				ruleId: "acme:flow/phrase:asap",
				level: "info",
				anchor: expect.objectContaining({
					offsets: {
						start: text.indexOf("start"),
						end: text.indexOf("start") + 5,
					},
				}),
			}),
		]);
	});

	it("reports an offset range that runs backwards as lint-crashed", () => {
		const found = reportOne("acme:flow/unreachable", 5, 1);
		expect(found).toEqual([
			expect.objectContaining({ ruleId: "core/lint-crashed" }),
		]);
	});

	it("reports a hook of a type without declared rules as lint-crashed", () => {
		const found = reportOne("acme:flow/unreachable", 0, 1, []);
		expect(found).toEqual([
			expect.objectContaining({ ruleId: "core/lint-crashed" }),
		]);
	});
});

describe("lintBody without declared rules", () => {
	it("makes any diagnostic of a type that declares no rules lint-crashed", () => {
		const undeclared = {
			lang: "flowchart",
			bare: "text",
			body: "text",
			schema: v.object({}),
			lintBody: () => [
				{
					ruleId: "acme:flow/unreachable",
					anchor: { startLine: 1, endLine: 1, offsets: { start: 0, end: 1 } },
					message: { key: "x", inputs: {} },
				},
			],
		} satisfies SyntaxContribution;
		const text = "```flowchart\nx\n```\n";
		const block = (parse(text, { blocks: table }) as Root)
			.children[0] as unknown as BlockNode;
		expect(
			lintRawBody(
				block,
				{ pluginId: "acme:flow", contribution: undeclared },
				text,
				{
					locale: "en",
					timeZone: "UTC",
				},
			),
		).toEqual([expect.objectContaining({ ruleId: "core/lint-crashed" })]);
	});
});

describe("fences inside containers", () => {
	it("keeps a fence inside a list item as code, with its language", () => {
		const list = nodesOf(
			"- item\n\n  ```flowchart\n  a -> b\n  ```\n",
		)[0] as unknown as {
			children: { children: { type: string; lang?: string }[] }[];
		};
		expect(list.children[0]?.children[1]).toMatchObject({
			type: "code",
			lang: "flowchart",
		});
	});

	it("keeps a fence inside a block quote as code", () => {
		const quote = nodesOf(
			"> ```flowchart\n> a -> b\n> ```\n",
		)[0] as unknown as {
			children: { type: string; lang?: string }[];
		};
		expect(quote.children[0]).toMatchObject({
			type: "code",
			lang: "flowchart",
		});
	});
});

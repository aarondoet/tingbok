import * as v from "valibot";
import { describe, expect, it } from "vitest";
import {
	agendaFlags,
	CORE_BLOCK_TABLE,
	hasInternal,
	INTERNAL_LANG,
	markAccess,
	outermostScopes,
	publicTitleOf,
	redundantMarkers,
	titleSchema,
} from "./internal.ts";
import { parse } from "./parse.ts";
import { createSyntaxRegistry, SyntaxRegistryError } from "./registry.ts";
import { scopeAnchors } from "./access.ts";

/** The access of every top-level node of a text, with the node's source text. */
function topLevel(text: string) {
	const tree = parse(text);
	return (tree.children as unknown as { type: string; access: string }[]).map(
		(node) => `${node.type}:${node.access}`,
	);
}

/** The text of every outermost internal scope. */
function scopesOf(text: string): string[] {
	const tree = parse(text);
	return outermostScopes(tree).map((span) => {
		const start = (span.first.position?.start.offset as number) ?? 0;
		const end = (span.last.position?.end.offset as number) ?? 0;
		return text.slice(start, end);
	});
}

describe("heading scopes", () => {
	it("covers the heading and everything up to the next heading of the same or a higher level", () => {
		const text = [
			"## Public one",
			"",
			"- open",
			"",
			'## Salary {internal title="Personnel matter"}',
			"",
			"- secret",
			"",
			"### Sub",
			"",
			"- secret too",
			"",
			"## After",
			"",
			"- open again",
			"",
		].join("\n");
		expect(scopesOf(text)).toEqual([
			'## Salary {internal title="Personnel matter"}\n\n- secret\n\n### Sub\n\n- secret too',
		]);
		expect(scopeAnchors(parse(text))).toEqual([
			{ anchor: "internal-1", title: "Personnel matter" },
		]);
		expect(topLevel(text)).toEqual([
			"heading:public",
			"list:public",
			"heading:internal",
			"list:internal",
			"heading:internal",
			"list:internal",
			"heading:public",
			"list:public",
		]);
	});

	it("uses the heading text as the public title when there is no title attribute", () => {
		const tree = parse("## Salary review {internal}\n\n- secret\n");
		expect(scopeAnchors(tree)).toEqual([
			{ anchor: "internal-1", title: "Salary review" },
		]);
	});

	it("keeps the heading text internal when a title is given, and shows only the title", () => {
		const tree = parse('## Salary {internal title="Personnel"}\n');
		expect(
			publicTitleOf(
				outermostScopes(tree)[0]?.first as NonNullable<
					ReturnType<typeof outermostScopes>[number]
				>["first"],
			),
		).toBe("Personnel");
	});

	it("gives a malformed internal heading no public title (its text may be secret)", () => {
		const tree = parse("## Plan {internal secret words\n\n- x\n");
		expect(hasInternal(tree)).toBe(true);
		expect(scopeAnchors(tree)).toEqual([
			{ anchor: "internal-1", title: undefined },
		]);
	});
});

describe("list items and task lines", () => {
	it("marks the item and its children, and nothing beside it", () => {
		const text = [
			"- Budget approved",
			'- Call Max {internal title="Complaint"}',
			"  - detail of the call",
			"- Closing",
			"",
		].join("\n");
		expect(scopesOf(text)).toEqual([
			'- Call Max {internal title="Complaint"}\n  - detail of the call',
		]);
	});

	it("marks only the child of a public item", () => {
		const text = '- parent\n  - child {internal title="Child"}\n  - sibling\n';
		expect(topLevel(text)).toEqual(["list:public"]);
		expect(scopesOf(text)).toEqual(['- child {internal title="Child"}']);
	});

	it("finds a nested heading marker inside a covering heading scope as redundant", () => {
		const tree = parse(
			'## A {internal title="x"}\n\n### B {internal}\n\n- c\n',
		);
		expect(redundantMarkers(tree)).toHaveLength(1);
	});

	it("reads the flag on a task line", () => {
		const text = "- [ ] Prepare the letter {internal #T-31}\n";
		expect(hasInternal(parse(text))).toBe(true);
		expect(scopeAnchors(parse(text))).toEqual([
			{ anchor: "internal-1", title: undefined },
		]);
	});

	it("leaves an escaped brace group as literal, public text", () => {
		const text = "- Use \\{internal}\n";
		expect(hasInternal(parse(text))).toBe(false);
	});

	it("fails closed: an unclosed group that names internal marks the item", () => {
		const text = '- Note {internal title="Note\n- public\n';
		const tree = parse(text);
		expect(scopeAnchors(tree)).toEqual([
			{ anchor: "internal-1", title: undefined },
		]);
	});

	it("fails closed: a group naming internal at the end of a later paragraph marks the item", () => {
		const text = "- Budget\n\n  Figures {internal}\n\n- Closing\n";
		expect(topLevel(text)).toEqual(["list:public"]);
		expect(scopesOf(text)).toEqual(["- Budget\n\n  Figures {internal}"]);
	});

	it("keeps the item public when the later group is escaped or does not name internal", () => {
		expect(hasInternal(parse("- Budget\n\n  Use \\{internal}\n"))).toBe(false);
		expect(hasInternal(parse("- Budget\n\n  Figures {#F-1}\n"))).toBe(false);
	});

	it("marks the item internal even when its first line holds a malformed block, and reports once", () => {
		const text = "- Note {#A bad=}\n\n  Figures {internal}\n";
		const tree = parse(text);
		const item = (tree.children[0] as unknown as { children: unknown[] })
			.children[0] as {
			malformed?: { group: string; internal: boolean };
			diagnostics?: unknown[];
		};
		expect(item.malformed).toEqual({ group: "{internal}", internal: true });
		expect(item.diagnostics).toHaveLength(1);
		expect(hasInternal(tree)).toBe(true);
	});
});

describe("internal fences", () => {
	it("marks a fence with a body and its children", () => {
		const text = [
			"```internal",
			"---",
			"title: Contract",
			"---",
			"Secret text",
			"",
			"- sub",
			"```",
			"",
		].join("\n");
		expect(topLevel(text)).toEqual(["block:internal"]);
		expect(scopeAnchors(parse(text))).toEqual([
			{ anchor: "internal-1", title: "Contract" },
		]);
	});

	it("treats a bodyless fence whose only key is a valid title as a public placeholder", () => {
		expect(topLevel("```internal\n---\ntitle: Public\n---\n```\n")).toEqual([
			"block:public",
		]);
		expect(topLevel("```internal\n```\n")).toEqual(["block:public"]);
		expect(
			hasInternal(parse("```internal\n---\ntitle: Public\n---\n```\n")),
		).toBe(false);
	});

	it("is not a placeholder when it has another key, a non-string title or a body", () => {
		for (const text of [
			"```internal\n---\ntitle: T\nid: x\n---\n```\n",
			"```internal\n---\ntitle: [a, b]\n---\n```\n",
			"```internal\n---\ntitle: T\n---\nbody\n```\n",
		]) {
			expect(topLevel(text), text).toEqual(["block:internal"]);
		}
	});

	it("fails closed: an invalid front matter is still internal", () => {
		expect(topLevel("```internal\n---\ntitle: [\n---\nx\n```\n")).toEqual([
			"block:internal",
		]);
	});

	it("runs an unterminated internal fence to the end of the document", () => {
		const text = "```internal\n---\ntitle: T\n---\nsecret\n\n- also secret\n";
		expect(scopesOf(text)).toEqual([text]);
	});

	it("marks a nested internal fence (code inside a list item) too", () => {
		const text = "- item\n\n  ```internal\n  secret\n  ```\n";
		expect(hasInternal(parse(text))).toBe(true);
	});
});

describe("marks and queries", () => {
	it("is idempotent", () => {
		const tree = parse('## A {internal title="x"}\n\n- b\n');
		const once = structuredClone(tree);
		expect(markAccess(tree)).toEqual(once);
	});

	it("finds the redundant markers inside a covering scope", () => {
		const tree = parse(
			'## A {internal title="x"}\n\n- b {internal}\n\n## C {internal}\n\n- d\n',
		);
		const found = redundantMarkers(tree) as unknown as { type: string }[];
		expect(found.map((node) => node.type)).toEqual(["listItem"]);
		expect(
			(found[0] as unknown as { position: { start: { offset: number } } })
				.position.start.offset,
		).toBe('## A {internal title="x"}\n\n'.length);
	});

	it("lists the agenda with the public title of each level-2 heading", () => {
		const tree = parse(
			'## Public\n\n- a\n\n## Secret {internal title="S"}\n\n- b\n\n### Sub\n',
		);
		expect(agendaFlags(tree)).toEqual([
			{ title: "Public", internal: false },
			{ title: "S", internal: true },
		]);
	});

	it("gives a heading with no text no public title, and a heading's image no text", () => {
		expect(agendaFlags(parse("## {internal}\n\n- x\n"))).toEqual([
			{ title: "", internal: true },
		]);
		expect(
			agendaFlags(parse("## Map ![pic](p.png) {internal}\n\n- x\n")),
		).toEqual([{ title: "Map", internal: true }]);
	});

	it("reports no internal part in a protocol without one", () => {
		expect(hasInternal(parse("## A\n\n- b {#x}\n"))).toBe(false);
	});

	it("keeps the title rules: plain text, at most 200 characters, one line", () => {
		expect(v.safeParse(titleSchema, "Plain title.").success).toBe(true);
		expect(v.safeParse(titleSchema, "x".repeat(201)).success).toBe(false);
		expect(v.safeParse(titleSchema, "two\nlines").success).toBe(false);
	});
});

describe("the reserved fence", () => {
	it("is core's: a plugin may not claim its name", () => {
		expect(CORE_BLOCK_TABLE.find(INTERNAL_LANG)?.pluginId).toBe("core");
		expect(() =>
			createSyntaxRegistry([
				{
					pluginId: "test:plugin",
					contribution: { lang: "internal", schema: v.object({}) },
				},
			]),
		).toThrow(SyntaxRegistryError);
	});

	it("is a block in every registry, so a fence of that name is never plain code", () => {
		const registry = createSyntaxRegistry([]);
		expect(registry.blockFor("internal")?.pluginId).toBe("core");
	});
});

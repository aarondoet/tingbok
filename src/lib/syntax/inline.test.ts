/*
 * The inline tokens: `@name` and `#tag` are read from text, never from code, HTML,
 * links or escapes; plugin triggers compete with them by position; `@name` is resolved through
 * the providers' claims, grouped by tier, and an ambiguous or unknown name leaves a warning.
 */
import type { MentionClaim } from "@tingbok/plugin-sdk";
import type { Root } from "mdast";
import { describe, expect, it } from "vitest";
import { parse } from "./parse.ts";
import {
	applyInlineTokens,
	chooseMention,
	MENTION_RULE,
	rankMentionClaims,
	resolveMentions,
	TAG_RULE,
	tagsIn,
	type InlineNode,
	type InlineRule,
} from "./inline.ts";

interface Seen {
	type: string;
	value?: string;
	name?: string;
	children?: Seen[];
	position?: {
		start: { line: number; column: number; offset: number };
		end: { line: number; column: number; offset: number };
	};
	[key: string]: unknown;
}

/** The phrasing content of the first paragraph, flattened to its token types and values. */
function inline(text: string, triggers: readonly InlineRule[] = []): Seen[] {
	const tree = parse(text, { inlineTriggers: triggers }) as unknown as Seen;
	const paragraph = tree.children?.[0] as Seen;
	return paragraph.children ?? [];
}

/** Every node of a tree of a given type, in document order. */
function nodesOf(tree: Root, type: string): InlineNode[] {
	const found: InlineNode[] = [];
	const visit = (node: Seen) => {
		if (node.type === type) found.push(node as InlineNode);
		for (const child of node.children ?? []) visit(child);
	};
	visit(tree as unknown as Seen);
	return found;
}

function claim(
	tier: MentionClaim["tier"],
	id: string,
	pluginId = "builtin:people",
): MentionClaim {
	return { tier, kind: "person", id, label: id.toUpperCase(), pluginId };
}

describe("@name and #tag", () => {
	it("reads a mention and a tag from a paragraph", () => {
		const nodes = inline("Ask @ann about #budget today.");
		expect(nodes.map((n) => n.type)).toEqual([
			"text",
			"mention",
			"text",
			"tag",
			"text",
		]);
		expect(nodes[1]).toMatchObject({ name: "ann", value: "@ann" });
		expect(nodes[3]).toMatchObject({ name: "budget", value: "#budget" });
	});

	it("keeps dots, hyphens and digits inside a name but not at its end", () => {
		const [mention] = inline("@anna.b-2. next");
		expect(mention).toMatchObject({
			type: "mention",
			name: "anna.b-2",
			value: "@anna.b-2",
		});
	});

	it("does not read a mention out of an address or a word", () => {
		expect(inline("x.@ann and a@b").map((n) => n.type)).toEqual(["text"]);
		// GFM turns an address into a link, which is opaque: no mention inside it.
		expect(
			inline("mail ann@example.org now").some((n) => n.type === "mention"),
		).toBe(false);
	});

	it("does not read a tag out of a path, a fragment or a word", () => {
		expect(inline("see /docs#budget and a#b").map((n) => n.type)).toEqual([
			"text",
		]);
	});

	it("reads names with unicode letters", () => {
		const [, mention] = inline("Danke @Zoë.");
		expect(mention).toMatchObject({ type: "mention", name: "Zoë" });
	});

	it("leaves code, HTML, links and images as they are", () => {
		const text =
			"`@ann` `#x` [@bob](https://example.org/#frag) ![#c](a.png) https://example.org/#top";
		expect(
			inline(text).some((n) => n.type === "mention" || n.type === "tag"),
		).toBe(false);
	});

	it("reads tokens in headings, lists and emphasis", () => {
		const tree = parse(
			"# Plan #q1\n\n- *@ann* owns it\n- [ ] #todo\n",
		) as unknown as Root;
		expect(nodesOf(tree, "mention").map((n) => n.name)).toEqual(["ann"]);
		expect(nodesOf(tree, "tag").map((n) => n.name)).toEqual(["q1", "todo"]);
	});

	it("keeps a backslash-escaped sign as written", () => {
		expect(
			inline("\\@ann and \\#x").some(
				(n) => n.type === "mention" || n.type === "tag",
			),
		).toBe(false);
	});

	it("gives every token its source position, on the right line", () => {
		const nodes = inline("first line\nsecond @ann");
		const mention = nodes.find((n) => n.type === "mention") as Seen;
		expect(mention.position?.start).toEqual({ line: 2, column: 8, offset: 18 });
		expect(mention.position?.end).toEqual({ line: 2, column: 12, offset: 22 });
	});
});

describe("applyInlineTokens", () => {
	it("gives a token no position when its text has none", () => {
		const tree = {
			type: "root",
			children: [
				{ type: "paragraph", children: [{ type: "text", value: "@ann" }] },
			],
		} as unknown as Root;
		applyInlineTokens(tree);
		const [text] = nodesOf(tree, "text");
		expect(text).toBeDefined();
		expect(nodesOf(tree, "mention")).toHaveLength(0);
	});

	it("skips an empty match of a plugin trigger", () => {
		const empty: InlineRule = {
			trigger: "~",
			pattern: /(?:)/g,
			toNode: () => ({ type: "empty" }),
		};
		expect(inline("plain", [empty]).map((n) => n.type)).toEqual(["text"]);
	});

	it("reads a plugin trigger and the earlier match wins where they overlap", () => {
		const trigger: InlineRule = {
			trigger: "!",
			pattern: /!\w+/,
			toNode: (match) => ({ type: "bang", value: match[0] }),
		};
		const nodes = inline("go !ann now @ann", [trigger]);
		expect(nodes.map((n) => n.type)).toEqual([
			"text",
			"bang",
			"text",
			"mention",
		]);
	});

	it("gives the core rule the match when a plugin trigger starts at the same place", () => {
		const trigger: InlineRule = {
			trigger: "@",
			pattern: /@ann/,
			toNode: () => ({ type: "plugin" }),
		};
		expect(inline("@ann", [trigger]).map((n) => n.type)).toEqual(["mention"]);
	});

	it("keeps the pattern's own flags and makes it global", () => {
		const trigger: InlineRule = {
			trigger: "%",
			pattern: /%(\d+)/i,
			toNode: (match) => ({ type: "percent", value: match[1] }),
		};
		expect(
			inline("%1 and %22", [trigger])
				.filter((n) => n.type === "percent")
				.map((n) => n.value),
		).toEqual(["1", "22"]);
	});

	it("reads the core rules by their own patterns", () => {
		expect(MENTION_RULE.trigger).toBe("@");
		expect(TAG_RULE.trigger).toBe("#");
	});
});

describe("chooseMention", () => {
	it("resolves to the single claim of the best tier", () => {
		const choice = chooseMention([
			claim("directory", "bob"),
			claim("protocol", "ann"),
		]);
		expect(choice).toEqual({
			kind: "resolved",
			claim: claim("protocol", "ann"),
		});
	});

	it("prefers the field owner over every other tier", () => {
		const choice = chooseMention([
			claim("protocol", "ann"),
			claim("field", "eve"),
		]);
		expect(choice).toEqual({ kind: "resolved", claim: claim("field", "eve") });
	});

	it("does not call two claims of the same person ambiguous", () => {
		const same = { ...claim("registry", "ann"), pluginId: "other" };
		expect(chooseMention([claim("registry", "ann"), same])).toMatchObject({
			kind: "resolved",
		});
	});

	it("reports two people of the best tier as ambiguous", () => {
		const choice = chooseMention([
			claim("registry", "ann"),
			claim("registry", "anna"),
		]);
		expect(choice.kind).toBe("ambiguous");
		expect(
			choice.kind === "ambiguous" && choice.claims.map((c) => c.id),
		).toEqual(["ann", "anna"]);
	});

	it("is unresolved without claims", () => {
		expect(chooseMention([])).toEqual({ kind: "unresolved" });
	});
});

describe("rankMentionClaims", () => {
	it("lists each person once, under the better tier, ordered by tier then label then id", () => {
		const ranked = rankMentionClaims([
			claim("directory", "zed"),
			claim("registry", "bob"),
			claim("field", "bob"),
			{ ...claim("registry", "amy"), label: "Same" },
			{ ...claim("registry", "aaa"), label: "Same" },
		]);
		expect(ranked.map((c) => `${c.tier}:${c.id}`)).toEqual([
			"field:bob",
			"registry:aaa",
			"registry:amy",
			"directory:zed",
		]);
	});

	it("keeps the first claim when two claims of one person share a tier", () => {
		const ranked = rankMentionClaims([
			claim("registry", "bob", "first"),
			claim("registry", "bob", "second"),
		]);
		expect(ranked.map((c) => c.pluginId)).toEqual(["first"]);
	});
});

describe("resolveMentions", () => {
	const scope = { protocolId: "p1", typeId: "board" };

	it("sets the choice on each mention and asks once per name and field", async () => {
		const tree = parse("@ann and @ann and @bob\n\nand @ann in a field") as Root;
		const asked: string[] = [];
		const findings = await resolveMentions(
			tree,
			async (name, context) => {
				asked.push(`${name}/${context.field ?? "-"}`);
				return name === "ann" ? [claim("protocol", "ann")] : [];
			},
			{ ...scope, field: "assignees" },
		);
		const mentions = nodesOf(tree, "mention");
		expect(
			mentions.map((m) => (m.resolution as { kind: string }).kind),
		).toEqual(["resolved", "resolved", "unresolved", "resolved"]);
		expect(asked).toEqual(["ann/assignees", "bob/assignees"]);
		expect(findings.map((f) => [f.ruleId, f.name])).toEqual([
			["core/unresolved-mention", "bob"],
		]);
	});

	it("warns about an ambiguous name and names its position", async () => {
		const tree = parse("Hi @ann") as Root;
		const findings = await resolveMentions(
			tree,
			async () => [claim("registry", "a"), claim("registry", "b")],
			scope,
		);
		expect(findings).toEqual([
			{
				ruleId: "core/ambiguous-mention",
				level: "warn",
				name: "ann",
				position: expect.objectContaining({
					start: expect.objectContaining({ offset: 3 }),
				}),
			},
		]);
	});

	it("gives a finding without a position for a mention that has none", async () => {
		const tree = {
			type: "root",
			children: [{ type: "mention", name: "ann", value: "@ann" }],
		} as unknown as Root;
		const findings = await resolveMentions(tree, async () => [], scope);
		expect(findings).toEqual([
			{
				ruleId: "core/unresolved-mention",
				level: "warn",
				name: "ann",
				position: undefined,
			},
		]);
	});

	it("reports no finding for a resolved name", async () => {
		const tree = parse("@ann") as Root;
		expect(
			await resolveMentions(tree, async () => [claim("field", "ann")], scope),
		).toEqual([]);
	});
});

describe("tagsIn", () => {
	it("lists the tags of every part, sorted and once each, and no tag inside code", () => {
		const tree = parse(
			[
				"Intro #beta and #alpha.",
				"",
				"## Old business",
				"",
				"- [ ] Paint #alpha the shed",
				"",
				"`#hidden` and a word#inside stay out.",
			].join("\n"),
		);
		expect(tagsIn(tree)).toEqual(["alpha", "beta"]);
	});

	it("is empty for a text without tags", () => {
		expect(tagsIn(parse("Plain text."))).toEqual([]);
	});
});

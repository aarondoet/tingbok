import type { SyntaxContribution } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { blockTypes, generatedPart, type PluginTexts } from "./generated.ts";

const message = (key: string) => ({ key }) as never;
const texts: PluginTexts = {
	title: (plugin, locale) => `${plugin} *${locale}*`,
	guide: (plugin) => (plugin === "acme:votes" ? "/docs/votes" : undefined),
	text: (_plugin, key, locale) =>
		`${(key as unknown as { key: string }).key} <${locale}>`,
};
const vote: SyntaxContribution = {
	lang: "vote",
	aliases: ["ballot", "poll"],
	schema: v.object({
		result: v.string(),
		tags: v.optional(v.array(v.string())),
		id: v.optional(v.pipe(v.string(), v.metadata({ undocumented: true }))),
		hidden: v.pipe(v.string(), v.metadata({ undocumented: true })),
		count: v.pipe(v.number(), v.integer()),
	}),
	nesting: { inside: { allow: ["core/internal"] } },
	abbreviation: {},
	docs: {
		description: message("what"),
		example: "````vote\n```\n````",
		shorthand: "vote `yes`",
	},
	lintRules: [
		{
			id: "acme:votes/count",
			level: "error",
			scope: "document",
			check: () => [],
		},
		{
			id: "acme:votes/late",
			level: "info",
			scope: "document",
			check: () => [],
			quickFixes: () => [],
		},
	] as never,
};
const registry = createSyntaxRegistry([
	{ pluginId: "acme:votes", contribution: vote },
	{
		pluginId: "acme:plain",
		contribution: {
			lang: "plain",
			schema: v.record(v.string(), v.string()) as never,
		},
	},
	{ pluginId: "acme:rules", contribution: {} },
]);
const part = (name: string, locale = "en", of = registry) =>
	generatedPart(name, locale, of, texts);

describe("the block types", () => {
	it("are core's and then the plugins', without contributions that add none", () => {
		expect(blockTypes(registry).map((b) => b.contribution.lang)).toEqual([
			"internal",
			"vote",
			"plain",
		]);
	});

	it("have a heading, a description, an example and their facts", () => {
		const [, internal, voted, plain] = part("block-types").split(/^### /m);
		expect(internal).toMatch(/^internal\n\n\S/);
		expect(internal).toContain("````markdown\n```internal\n---\n");
		// Core's own block has no plugin and is never inside itself.
		expect(internal).not.toContain("**Plugin:**");
		expect(voted).toContain("what \\<en\\>");
		// The fence is longer than any in the example.
		expect(voted).toContain("`````markdown\n````vote\n```\n````\n`````");
		expect(voted).toContain("`ballot`, `poll`");
		expect(voted).toContain("`result` (required), `tags`, `count` (required)");
		expect(voted).not.toMatch(/`id`|`hidden`/);
		expect(voted).toContain("`` vote `yes` ``");
		expect(voted).toContain("[acme:votes \\*en\\*](/docs/votes)");
		expect(voted).toMatch(/:\*\* yes$/m);
		expect(plain).toContain("- **Plugin:** acme:plain \\*en\\*");
		expect(plain).not.toContain("```");
	});

	it("say so when a plugin does not describe its block", () => {
		const plain = part("block-types").split("### plain")[1]!;
		expect(plain).toMatch(/^\n\n[A-Z]/);
		expect(part("block-types", "de").split("### plain")[1]).not.toBe(plain);
	});

	it("are described in the language of the page", () => {
		expect(part("block-types", "de")).toContain("what \\<de\\>");
	});
});

describe("the task statuses", () => {
	it("are a table of characters and statuses", () => {
		const lines = part("task-statuses").split("\n");
		expect(lines[1]).toBe("| --- | --- |");
		expect(lines).toHaveLength(2 + registry.statuses.length);
		expect(lines).toContain("| `- [x]` | `resolved` |");
	});

	it("escape the character that separates the cells", () => {
		const piped = createSyntaxRegistry([
			{
				pluginId: "acme:p",
				contribution: {
					checkboxStates: [
						{ char: "|", status: "paused", label: message("paused") },
					],
				},
			},
		]);
		expect(part("task-statuses", "en", piped)).toContain(
			"| `- [\\|]` | `paused` |",
		);
	});
});

describe("the rules of the plugins", () => {
	it("name their level, quick fixes and plugin", () => {
		const [, count, late] = part("plugin-rules").split(/^### /m);
		expect(count).toMatch(/^acme:votes\/count\n\n/);
		expect(count).toContain("[acme:votes \\*en\\*](/docs/votes)");
		expect(count).toMatch(/:\*\* no$/m);
		expect(late).toMatch(/:\*\* yes$/m);
	});

	it("say so when no plugin has any", () => {
		expect(part("plugin-rules", "en", createSyntaxRegistry([]))).toMatch(
			/^[A-Z].*\.$/,
		);
	});
});

it("gives nothing for a part that does not exist", () => {
	expect(part("gone")).toBe("");
});

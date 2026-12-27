import type {
	Diagnostic,
	ProtocolTree,
	SyntaxContribution,
} from "@tingbok/plugin-sdk";
import * as Y from "@y/y";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import {
	contribution as lintNote,
	LINT_PLUGIN_ID,
} from "../../../tests/fixtures/plugins/lint-rules/rules.ts";
import {
	renamedAuthor,
	type SurfaceLintData,
} from "../../../tests/fixtures/plugins/example-surface/lint.ts";
import { editedText } from "./edit.ts";
import { applyPluginFix } from "./plugin-fix.ts";
import { applyQuickFix, providerFor } from "./quickfix.ts";
import { createSyntaxRegistry } from "./registry.ts";

const note = {
	lang: "note",
	bare: "yaml",
	body: "markdown",
	schema: v.looseObject({}),
} satisfies SyntaxContribution;

const registry = createSyntaxRegistry([
	{ pluginId: LINT_PLUGIN_ID, contribution: lintNote },
	{ pluginId: "acme:note", contribution: note },
	{
		pluginId: "example:surface",
		contribution: {
			lang: "surface-note",
			body: "text",
			schema: v.object({ by: v.optional(v.string()) }),
			lintRules: [renamedAuthor],
		},
	},
]);

/** The tree as a plugin's fix edits it. */
interface Editable {
	type: string;
	value?: string;
	children: Editable[];
	frontMatter: {
		data: Record<string, unknown>;
		document: { set(key: string, value: unknown): void };
	};
}

/** The text a fix makes of `before`. */
const fixed = (before: string, fix: (tree: Editable) => unknown) =>
	editedText(
		before,
		(tree) =>
			applyPluginFix(
				(current) => fix(current as unknown as Editable) as ProtocolTree,
				tree as unknown as ProtocolTree,
				registry,
			) as never,
		registry,
	);

/** Text the serializer would write differently, which a fix must leave alone. */
const LOOSE = "*  one\n*  two\n\n__bold__\n";

const NOTE = `\`\`\`note
---
# who said it
by:   kim
tags: [a,   b]
---
Hello *there*
\`\`\`
`;

describe("the quick fix of a plugin", () => {
	/** The text after the user applied a fix, as the editor applies it. */
	function applied(
		text: string,
		data: Record<string, unknown>,
		snapshot: { ruleId: Diagnostic["ruleId"]; anchorText: string },
		fixId: string,
	): string {
		const ytext = new Y.Doc().get("text");
		ytext.insert(0, text);
		const context = {
			locale: "en",
			timeZone: "UTC",
			directory: [],
			attendees: [],
			earlierOccurrences: [],
			attachments: [],
			data,
		};
		const rules = { protocol: {}, type: {}, settings: {} } as never;
		const outcome = applyQuickFix({
			ytext,
			origin: "user",
			registry,
			lint: { registry, context, rules },
			providerFor: providerFor(registry),
			context: { ...context, settings: {} } as never,
			snapshot,
			fixId,
		});
		expect(outcome).toEqual({ status: "applied" });
		return ytext.toString();
	}

	it("changes the text of a protocol when the user applies it", () => {
		const text = `## One\n\n${LOOSE}\nThis is tbd.\n`;
		const snapshot = { ruleId: "example:lint/tbd", anchorText: "tbd" };
		expect(applied(text, {}, snapshot, "replace:done")).toBe(
			text.replace("tbd", "done"),
		);
	});

	it("reads what the plugin's server gave the lint", () => {
		const block = "```surface-note\n---\nby: kim\n---\nBring the keys\n```";
		const text = `## One\n\n${LOOSE}\n${block}\n`;
		const data = {
			"example:surface": {
				renamed: { kim: "lee" },
			} satisfies SurfaceLintData,
		};
		const snapshot = {
			ruleId: "example:surface/renamed-author",
			anchorText: block,
		};
		expect(applied(text, data, snapshot, "rename")).toBe(
			text.replace("kim", "lee"),
		);
	});

	it("writes a changed text, and copies everything around it", () => {
		expect(
			fixed(`${LOOSE}\nChange me\n\n${LOOSE}`, (tree) => {
				tree.children[2]!.children[0]!.value = "Changed";
			}),
		).toBe(`${LOOSE}\nChanged\n\n${LOOSE}`);
	});

	it("changes nothing when the fix does not", () => {
		expect(fixed(`${LOOSE}\n${NOTE}`, () => {})).toBe(`${LOOSE}\n${NOTE}`);
	});

	it("takes a changed value of the front matter, with the comments and the order of the keys", () => {
		const inPlace = fixed(`${LOOSE}\n${NOTE}`, (tree) => {
			const { data } = tree.children[2]!.frontMatter;
			data.by = "lee";
			data.done = true;
		});
		expect(inPlace).toContain("# who said it\nby: lee\ntags:");
		expect(inPlace).toContain("done: true\n---\nHello *there*");
		expect(inPlace.startsWith(LOOSE)).toBe(true);
	});

	it("takes a front matter edited as a YAML document", () => {
		expect(
			fixed(NOTE, (tree) => {
				tree.children[0]!.frontMatter.document.set("by", "lee");
			}),
		).toContain("# who said it\nby: lee\n");
	});

	it("leaves a front matter that cannot be read as it is", () => {
		const broken = "```note\n---\nby: [\n---\nHello\n```\n";
		expect(
			fixed(`${broken}\nChange me\n`, (tree) => {
				tree.children[1]!.children[0]!.value = "Changed";
			}),
		).toBe(`${broken}\nChanged\n`);
	});

	it("writes a new node, and leaves out a removed one", () => {
		expect(
			fixed(`One\n\n${LOOSE}\nThree\n`, (tree) => {
				tree.children.shift();
				tree.children.push({
					type: "paragraph",
					children: [{ type: "text", value: "Four" }],
				} as Editable);
			}),
		).toBe(`${LOOSE}\nThree\n\nFour\n`);
	});

	it("takes the tree a fix returns, and still copies what it kept", () => {
		expect(
			fixed(`${LOOSE}\nChange me\n`, (tree) => ({
				...tree,
				children: tree.children.map((node, index) =>
					index === 2
						? { ...node, children: [{ type: "text", value: "Changed" }] }
						: { ...node },
				),
			})),
		).toBe(`${LOOSE}\nChanged\n`);
	});

	it("writes a block the fix made, with the front matter it was given", () => {
		const made = fixed(NOTE, (tree) => {
			const block = tree.children[0]!;
			tree.children.push({
				...block,
				position: undefined,
				children: [],
			} as never);
		});
		expect(made.match(/# who said it/g)).toHaveLength(2);
	});
});

/*
 * Plugin lint rules through the lint engine: their diagnostics on both parse paths, the suppression
 * pass over them, and the protocol context they need. The rules are a plugin's, not core's.
 */
import type {
	Diagnostic,
	LintRuleDef,
	PluginDiagnostic,
	ProtocolTree,
	SyntaxContribution,
} from "@tingbok/plugin-sdk";
import type { Root } from "mdast";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { combine } from "./combine.ts";
import { type LintOptions, lintCombined, lintRoot } from "./lint.ts";
import { parse, parseBlocks } from "./parse.ts";
import type { PluginRuleContext } from "./plugin-rules.ts";
import { createSyntaxRegistry, type Registration } from "./registry.ts";

/** A plugin's note block, whose rules read the text of its agenda item. */
const note = {
	lang: "note",
	bare: "yaml",
	body: "markdown",
	schema: v.looseObject({}),
	lintRules: [
		{
			// Reports the configured phrase, one dynamic instance per phrase.
			id: "acme:style/phrase",
			level: "warn",
			instances: "dynamic",
			scope: "block",
			check: (tree, ctx) =>
				occurrences(tree, String(ctx.settings ?? "")).map((found) => ({
					...found,
					ruleId: `acme:style/phrase:${String(ctx.settings)}`,
				})),
		},
		{
			// A critical document rule: it can never be suppressed.
			id: "acme:style/forbidden",
			level: "critical",
			check: (tree) =>
				occurrences(tree, "forbidden").map((found) => ({
					...found,
					ruleId: "acme:style/forbidden",
				})),
		},
	] satisfies LintRuleDef[],
} satisfies SyntaxContribution;

const registrations: Registration[] = [
	{ pluginId: "acme:style", contribution: note },
];
const registry = createSyntaxRegistry(registrations);

/** The protocol context the rules read; the settings name the phrase the rule looks for. */
const rules: PluginRuleContext = {
	protocol: {
		id: "protocol-1",
		date: Temporal.PlainDate.from("2026-12-09"),
		status: "draft",
	},
	type: { id: "board", shortName: "Board" },
	settings: { "acme:style": "asap" },
};

const options: LintOptions = {
	registry,
	context: {
		locale: "en",
		timeZone: "UTC",
		directory: [],
		attendees: [],
		earlierOccurrences: [],
		attachments: [],
	},
	rules,
};

/**
 * The diagnostics of the text in the text nodes that contain the word, one per occurrence. The
 * rules' own nodes are the text's, so the positions are the document's.
 */
function occurrences(tree: ProtocolTree, word: string): PluginDiagnostic[] {
	const found: PluginDiagnostic[] = [];
	const visit = (node: unknown): void => {
		const current = node as {
			type?: string;
			value?: unknown;
			children?: unknown[];
			position?: { start: { offset: number }; end: { offset: number } };
		};
		if (
			current.type === "text" &&
			typeof current.value === "string" &&
			word !== "" &&
			current.position !== undefined
		) {
			let at = current.value.indexOf(word);
			while (at !== -1) {
				const start = current.position.start.offset + at;
				found.push({
					ruleId: "",
					anchor: {
						startLine: 1,
						endLine: 1,
						offsets: { start, end: start + word.length },
					},
					message: { key: "acme_style_found", inputs: {} },
				});
				at = current.value.indexOf(word, at + word.length);
			}
		}
		for (const child of current.children ?? []) {
			visit(child);
		}
	};
	for (const child of (tree as unknown as { children: unknown[] }).children) {
		visit(child);
	}
	return found;
}

const text = [
	"## One",
	"",
	"We need this asap. <!-- lint-ignore acme:style/phrase:asap -->",
	"",
	"## Two",
	"",
	"Do it asap, and nothing is forbidden. <!-- lint-ignore acme:style/forbidden -->",
	"",
].join("\n");

/** The diagnostics of one rule, with their suppression. */
function of(diagnostics: readonly Diagnostic[], ruleId: string) {
	return diagnostics.filter((d) => d.ruleId === ruleId);
}

/** Lints the text on both paths, which must agree. */
function lintBoth(source: string, extra: Partial<LintOptions> = {}) {
	const merged = { ...options, ...extra };
	const whole = lintRoot(
		parse(source, registry.parseOptions) as Root,
		source,
		merged,
	);
	const split = lintCombined(
		combine(parseBlocks(source, registry.parseOptions)),
		merged,
	);
	expect(split).toEqual(whole);
	return whole;
}

describe("plugin lint rules in the engine", () => {
	it("reports a block-scope rule on each block, at the positions of the document", () => {
		const diagnostics = lintBoth(text);
		const phrase = of(diagnostics, "acme:style/phrase:asap");
		expect(phrase.map((d) => d.anchor.offsets)).toEqual([
			{ start: text.indexOf("asap."), end: text.indexOf("asap.") + 4 },
			{ start: text.indexOf("asap,"), end: text.indexOf("asap,") + 4 },
		]);
		expect(phrase.every((d) => d.level === "warn")).toBe(true);
	});

	it("suppresses a dynamic instance by its full ID, on its line", () => {
		const diagnostics = lintBoth(text);
		const [first, second] = of(diagnostics, "acme:style/phrase:asap");
		expect(first?.suppression).toEqual({ scope: "instance" });
		expect(second?.suppression).toBeUndefined();
	});

	it("reports a critical plugin rule, and a suppression of it has no effect", () => {
		const diagnostics = lintBoth(text);
		const [forbidden] = of(diagnostics, "acme:style/forbidden");
		expect(forbidden?.level).toBe("critical");
		expect(forbidden?.suppression).toBeUndefined();
		expect(of(diagnostics, "core/unsuppressible")).toHaveLength(1);
	});

	it("reports nothing from a plugin rule when the run has no protocol context", () => {
		const diagnostics = lintBoth(text, { rules: undefined });
		expect(diagnostics.filter((d) => d.ruleId.startsWith("acme:"))).toEqual([]);
		expect(diagnostics.some((d) => d.ruleId === "core/lint-crashed")).toBe(
			false,
		);
	});

	it("gives a rule the settings of its own plugin, so a changed setting changes the result", () => {
		const changed = lintBoth(text, {
			rules: { ...rules, settings: { "acme:style": "forbidden" } },
		});
		expect(of(changed, "acme:style/phrase:asap")).toEqual([]);
		expect(of(changed, "acme:style/phrase:forbidden")).toHaveLength(1);
		const unset = lintBoth(text, { rules: { ...rules, settings: {} } });
		expect(
			unset.filter((d) => d.ruleId.startsWith("acme:style/phrase")),
		).toEqual([]);
	});

	it("reports the crash of a plugin rule that returns an undeclared rule, naming the plugin and the rule", () => {
		const broken = createSyntaxRegistry([
			{
				pluginId: "acme:style",
				contribution: {
					lintRules: [
						{
							id: "acme:style/forbidden",
							level: "critical",
							check: () => [
								{
									ruleId: "acme:style/other",
									anchor: {
										startLine: 1,
										endLine: 1,
										offsets: { start: 0, end: 1 },
									},
									message: { key: "x", inputs: {} },
								},
							],
						},
					],
				},
			},
		]);
		const diagnostics = lintRoot(
			parse(text, broken.parseOptions) as Root,
			text,
			{ ...options, registry: broken },
		);
		const crashes = of(diagnostics, "core/lint-crashed");
		expect(crashes).toHaveLength(1);
		expect(crashes[0]?.message).toEqual({
			key: "diagnostic_lint_crashed",
			inputs: { plugin: "acme:style", check: "acme:style/forbidden" },
		});
	});
});

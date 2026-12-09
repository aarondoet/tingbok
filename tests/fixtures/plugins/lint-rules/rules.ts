/*
 * A fixture plugin for the lint conformance checks: one static rule with a quick fix, one dynamic rule
 * whose instances come from its settings, and one critical rule. Its syntax is a block type, so the
 * rules run on the agenda blocks of a protocol.
 */
import type {
	LintRuleDef,
	PluginDiagnostic,
	ProtocolTree,
	SyntaxContribution,
} from "@tingbok/plugin-sdk";
import * as v from "valibot";

export const LINT_PLUGIN_ID = "example:lint";

/** The text nodes of a tree that contain a word, as diagnostics whose rule ID the caller sets. */
function hits(tree: ProtocolTree, word: string): PluginDiagnostic[] {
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
					message: { key: "example_lint_found", inputs: { word } },
				});
				at = current.value.indexOf(word, at + word.length);
			}
		}
		for (const child of current.children ?? []) {
			visit(child);
		}
	};
	for (const child of tree.children) {
		visit(child);
	}
	return found;
}

/** Replaces a word in every text node of a tree. */
function replaceWord(tree: ProtocolTree, word: string, with_: string): void {
	const visit = (node: unknown): void => {
		const current = node as {
			type?: string;
			value?: unknown;
			children?: unknown[];
		};
		if (current.type === "text" && typeof current.value === "string") {
			current.value = current.value.replaceAll(word, with_);
		}
		for (const child of current.children ?? []) {
			visit(child);
		}
	};
	for (const child of tree.children) {
		visit(child);
	}
}

/** The phrases a protocol's rules look for, from the plugin's settings snapshot. */
function phrasesOf(settings: unknown): string[] {
	return (settings as { phrases?: string[] } | undefined)?.phrases ?? [];
}

const placeholder = undefined as never;

export const lintRules: LintRuleDef[] = [
	{
		id: "example:lint/tbd",
		level: "warn",
		scope: "block",
		check: (tree) =>
			hits(tree, "tbd").map((found) => ({
				...found,
				ruleId: "example:lint/tbd",
			})),
		quickFixes: () => [
			{
				id: "replace:done",
				label: placeholder,
				apply(tree) {
					replaceWord(tree, "tbd", "done");
				},
			},
		],
	},
	{
		id: "example:lint/phrase",
		level: "error",
		instances: "dynamic",
		scope: "document",
		check: (tree, ctx) =>
			phrasesOf(ctx.settings).flatMap((phrase) =>
				hits(tree, phrase).map((found) => ({
					...found,
					ruleId: `example:lint/phrase:${phrase}`,
				})),
			),
	},
	{
		id: "example:lint/secret",
		level: "critical",
		check: (tree) =>
			hits(tree, "SECRET").map((found) => ({
				...found,
				ruleId: "example:lint/secret",
			})),
	},
];

/** The fixture's syntax: a block type with markdown content, whose rules are above. */
export const contribution = {
	lang: "lintnote",
	bare: "yaml",
	body: "markdown",
	schema: v.looseObject({}),
	lintRules,
} satisfies SyntaxContribution;

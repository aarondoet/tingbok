/*
 * The block that holds a text written by AI. It stands in the protocol until somebody has read it: the rule `unchecked`
 * cannot be suppressed and blocks publishing. Pure and isomorphic.
 */
import type {
	LintRuleDef,
	PluginDiagnostic,
	SyntaxNode,
} from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { BLOCK_LANG, type Source, SOURCES } from "./types.ts";

export const aiTextBlock = v.object({
	/** Names the block, so that "Checked" finds it wherever it was moved. */
	ref: v.optional(v.pipe(v.string(), v.maxLength(64))),
	from: v.optional(v.picklist(SOURCES)),
});

/** The block as it enters the protocol. The text has gone through `plainMarkdown`, so it holds no fence. */
export const blockOf = (ref: string, from: Source, text: string): string =>
	[
		`\`\`\`${BLOCK_LANG}`,
		"---",
		`ref: "${ref}"`,
		`from: ${from}`,
		"---",
		text,
		"```",
	].join("\n");

/**
 * What a model wrote, as Markdown that holds paragraphs and simple lists and nothing else: no heading that would change
 * the agenda, no block, image, reference or tag. So a sentence of the meeting can never become markup. An address stays
 * readable as what it is.
 */
export function plainMarkdown(answer: string): string {
	const lines = answer
		// Some models tell what they think first.
		.replace(/^\s*<think>.*?<\/think>/su, "")
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => !/^(?:```.*|~~~.*|([-=*_])(?:\s*\1)+)$/.test(line))
		.map((line) => line.replace(/^(?:(?:#{1,6}|>)\s+)+/, ""));
	const written: string[] = [];
	for (const line of lines) {
		const [, mark = "", text] = /^([-*+•]\s+|\d{1,4}[.)]\s+)?(.*)$/su.exec(
			line,
		)!;
		const isList = mark !== "";
		const isNumber = /^\d/.test(mark);
		const content = text!
			.replace(/\*\*|__/g, "")
			.replace(/[\\`*_[\]{}<>|~#@^$=]/g, String.raw`\$&`)
			.replace(/&(?=#?\w+;)/g, String.raw`\&`)
			.replace(/^([-+])(?=\s|$)/, String.raw`\$1`)
			.replace(/^(\d+)([.)])(?=\s|$)/, String.raw`$1\$2`);
		if (content === "") {
			if (written.at(-1) !== "") written.push("");
			continue;
		}
		// A list needs an empty line before and after it, or it would go on in the paragraph.
		const previous = written.at(-1) ?? "";
		if (previous !== "" && isItem(previous) !== isList) written.push("");
		written.push(
			isList ? `${isNumber ? mark.trim() : "-"} ${content}` : content,
		);
	}
	return written.join("\n").trim();
}
const isItem = (line: string): boolean => /^(?:-|\d+[.)])\s/.test(line);

/** Text as somebody reads it, without the backslashes of Markdown. */
export const readable = (markdown: string): string =>
	markdown.replace(/\\([!-/:-@[-`{-~])/g, "$1").trim();

type Position = Record<"start" | "end", { line: number; offset?: number }>;

/** All blocks of the type, at any depth. */
function* blocksIn(node: SyntaxNode): Generator<SyntaxNode> {
	if (node.type === "block" && node["lang"] === BLOCK_LANG) yield node;
	for (const child of node.children ?? []) yield* blocksIn(child);
}

export const uncheckedRule: LintRuleDef = {
	id: "tingbok:ai-assist/unchecked",
	level: "critical",
	check: (tree) =>
		[...blocksIn(tree)].map((node): PluginDiagnostic => {
			const { start, end } = node["position"] as Position;
			return {
				ruleId: "tingbok:ai-assist/unchecked",
				anchor: {
					startLine: start.line,
					endLine: end.line,
					offsets: { start: start.offset!, end: end.offset! },
				},
				message: { key: "plugin_tingbok_ai_assist_unchecked", inputs: {} },
			};
		}),
};

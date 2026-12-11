/*
 * Lint in the source editor: the protocol's diagnostics as CodeMirror diagnostics for the gutter and
 * the panel. The level is written out in the message as well as shown by the marker's colour and
 * icon, so no meaning rests on colour alone. The actions of a diagnostic (ignore, quick fixes) come
 * with their own tasks (P4-18, P4-22).
 */
import type { Diagnostic as EditorDiagnostic } from "@codemirror/lint";
import type { Diagnostic, DiagnosticLevel } from "#lib/syntax/diagnostics.ts";
import { lintRoot, type LintOptions } from "#lib/syntax/lint.ts";
import { parse } from "#lib/syntax/parse.ts";
import { messageText } from "./messages.ts";

/** The marker's severity per level: critical is shown as an error, the level label says which. */
const SEVERITY: Record<DiagnosticLevel, EditorDiagnostic["severity"]> = {
	info: "info",
	warn: "warning",
	error: "error",
	critical: "error",
};

/** The diagnostic's message with its level in front: "Error: The line …". */
function messageOf(
	diagnostic: Diagnostic,
	context: { locale: string; timeZone: string },
): string {
	const level = messageText(`source_editor_level_${diagnostic.level}`, context);
	const message = messageText(
		diagnostic.message.key,
		context,
		diagnostic.message.inputs,
	);
	return `${level}: ${message}`;
}

/**
 * The diagnostics of the text. `onProblems` is told the count, for the toolbar button; a diagnostic
 * whose anchor lies outside the text is clamped to it.
 */
export function editorDiagnostics(
	text: string,
	options: LintOptions,
	onProblems?: (count: number) => void,
): EditorDiagnostic[] {
	const tree = parse(text, options.registry.parseOptions);
	const found = lintRoot(tree, text, options);
	onProblems?.(found.length);
	return found.map((diagnostic) => {
		const from = Math.min(diagnostic.anchor.offsets.start, text.length);
		const to = Math.min(
			Math.max(diagnostic.anchor.offsets.end, from),
			text.length,
		);
		return {
			from,
			to,
			severity: SEVERITY[diagnostic.level],
			message: messageOf(diagnostic, options.context),
			source: diagnostic.ruleId,
		};
	});
}

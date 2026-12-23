/*
 * Lint in the source editor: the protocol's diagnostics as CodeMirror diagnostics for the gutter and
 * the panel. The level is written out in the message as well as shown by the marker's colour and
 * icon, so no meaning rests on colour alone. The actions of a diagnostic (ignore, quick fixes) come
 * with their own tasks (P4-18, P4-22).
 */
import {
	type Diagnostic as EditorDiagnostic,
	forceLinting,
} from "@codemirror/lint";
import { StateEffect } from "@codemirror/state";
import type { EditorView, ViewUpdate } from "@codemirror/view";
import type { Diagnostic, DiagnosticLevel } from "#lib/syntax/diagnostics.ts";
import type { LintOptions } from "#lib/syntax/lint.ts";
import { diagnosticItems, type DiagnosticItem } from "../diagnostics/items.ts";
import { messageText } from "./messages.ts";

const lintAgain = StateEffect.define<null>();

/** The linter's `needsRefresh`: whether an update asks for a lint of the same text. */
export function asksForLint(update: ViewUpdate): boolean {
	return update.transactions.some((transaction) =>
		transaction.effects.some((effect) => effect.is(lintAgain)),
	);
}

/**
 * Lints now, also when the text has not changed. `forceLinting` alone only brings a pending lint forward and
 * does nothing in an idle editor, so the effect asks for one first.
 */
export function relint(view: EditorView): void {
	view.dispatch({ effects: lintAgain.of(null) });
	forceLinting(view);
}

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
 * whose anchor lies outside the text is clamped to it. `render` makes the element that the panel and
 * the tooltip show for a diagnostic (its message with the actions); without it CodeMirror shows the
 * message as text.
 */
export function editorDiagnostics(
	text: string,
	options: LintOptions,
	onProblems?: (count: number) => void,
	render?: (item: DiagnosticItem) => HTMLElement,
): EditorDiagnostic[] {
	return editorDiagnosticsOf(
		diagnosticItems(text, options),
		text,
		options,
		onProblems,
		render,
	);
}

/** The CodeMirror diagnostics of items that were linted already. */
export function editorDiagnosticsOf(
	items: readonly DiagnosticItem[],
	text: string,
	options: LintOptions,
	onProblems?: (count: number) => void,
	render?: (item: DiagnosticItem) => HTMLElement,
): EditorDiagnostic[] {
	onProblems?.(items.length);
	return items.map((item) => {
		const { diagnostic } = item;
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
			...(render === undefined ? {} : { renderMessage: () => render(item) }),
		};
	});
}

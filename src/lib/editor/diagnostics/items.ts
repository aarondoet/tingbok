/*
 * The diagnostics of a text as the editors list them: the diagnostic, its message in the reader's
 * language and the ignore actions it offers. Suppressed diagnostics are listed too (dimmed, with
 * "Remove ignore"): they are never hidden.
 */
import type { Diagnostic } from "@tingbok/plugin-sdk";
import { type LintOptions, lintRoot } from "#lib/syntax/lint.ts";
import { parse } from "#lib/syntax/parse.ts";
import { messageText } from "../source/messages.ts";
import { type IgnoreAvailability, ignoreAvailability } from "./ignore.ts";
import type { FixOption, QuickFixes } from "./quickfixes.ts";

/** One listed diagnostic. */
export interface DiagnosticItem {
	readonly diagnostic: Diagnostic;
	/** The message without its level. */
	readonly message: string;
	readonly availability: IgnoreAvailability;
	/** The quick fixes of the diagnostic, in the rule's order; none without quick fixes. */
	readonly fixes: readonly FixOption[];
}

/** The items of a text, in the order lint reports them. */
export function diagnosticItems(
	text: string,
	options: LintOptions,
	quickFixes?: QuickFixes,
): DiagnosticItem[] {
	const tree = parse(text, options.registry.parseOptions);
	const diagnostics = lintRoot(tree, text, options);
	const fixes = quickFixes?.fixesOf(diagnostics, text) ?? [];
	return diagnostics.map((diagnostic, index) => ({
		diagnostic,
		message: messageText(
			diagnostic.message.key,
			options.context,
			diagnostic.message.inputs,
		),
		availability: ignoreAvailability(tree, diagnostic),
		fixes: fixes[index] ?? [],
	}));
}

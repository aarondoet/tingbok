/*
 * Quick fixes in the editors: the fixes of a diagnostic as buttons' data (id and label in the reader's
 * language, at most five, in the rule's order) and applying one as a single undo step. The lint data
 * and the clock come from the editor, so a time fix offers the minute it is asked in; the editors ask
 * again every minute.
 */
import type { Diagnostic, ProtocolTree } from "@tingbok/plugin-sdk";
import type { Temporal } from "#lib/time/temporal.ts";
import { absoluteReminder } from "#lib/syntax/core-fixes.ts";
import type { LintOptions } from "#lib/syntax/lint.ts";
import { parse } from "#lib/syntax/parse.ts";
import type { PluginRuleContext } from "#lib/syntax/plugin-rules.ts";
import {
	type ApplyOutcome,
	applyQuickFix,
	providerFor,
	quickFixContextOf,
	quickFixesOf,
} from "#lib/syntax/quickfix.ts";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import { vocabularyOf } from "#lib/syntax/vocabulary.ts";
import { messageText } from "../source/messages.ts";
import { m } from "#lib/i18n/generated/messages.js";
import type { ActionHost } from "./actions.ts";

/** How often the editors ask for the fixes again, so a fix that depends on the time stays current. */
export const FIX_REFRESH_MS = 60_000;

/** The most candidates offered for one diagnostic. */
export const MAX_FIXES = 5;

/** One fix as a button: its identifier within the rule and its label. */
export interface FixOption {
	readonly id: string;
	readonly label: string;
}

/** What the quick fixes are made from. */
export interface QuickFixOptions {
	readonly registry: SyntaxRegistry;
	readonly lint: LintOptions;
	/** The protocol, its type and the plugin settings the fixes read. */
	readonly rules: PluginRuleContext;
	readonly now: () => Temporal.Instant;
	/** When the protocol first became a draft, once it has. */
	readonly draftedAt?: Temporal.Instant;
}

/** The quick fixes of one protocol's editors. */
export interface QuickFixes {
	/** The wall-clock time a relative reminder offset stands for now; `undefined` for any other text. */
	explicitReminder(offset: string): string | undefined;
	/** The fixes of each diagnostic of `text`, in the order of `diagnostics`. */
	fixesOf(diagnostics: readonly Diagnostic[], text: string): FixOption[][];
	/** Applies a fix as one undo step; nothing is written unless the status is `applied`. */
	apply(
		host: ActionHost,
		diagnostic: Diagnostic,
		fixId: string,
	): ApplyOutcome["status"];
}

export function createQuickFixes(options: QuickFixOptions): QuickFixes {
	const { registry, lint } = options;
	const lookup = providerFor(registry);
	const vocabulary = vocabularyOf({
		registry,
		meetingType: lint.meetingType,
		claims: lint.claims,
		categories: lint.context.motions?.categories.map((entry) => entry.key),
	});
	const context = () =>
		quickFixContextOf({
			rules: options.rules,
			locale: lint.context.locale,
			timeZone: lint.context.timeZone,
			now: options.now,
			draftedAt: options.draftedAt,
			lint: lint.context,
			vocabulary,
		});
	return {
		explicitReminder: (offset) =>
			absoluteReminder(offset, {
				now: options.now,
				timeZone: lint.context.timeZone,
				draftedAt: options.draftedAt,
			}),
		fixesOf(diagnostics, text) {
			if (diagnostics.length === 0) {
				return [];
			}
			const tree = parse(
				text,
				registry.parseOptions,
			) as unknown as ProtocolTree;
			const ctx = context();
			return diagnostics.map((diagnostic) =>
				quickFixesOf(lookup(diagnostic.ruleId), diagnostic, tree, ctx)
					.slice(0, MAX_FIXES)
					.map((fix) => ({
						id: fix.id,
						label: messageText(fix.label.key, lint.context, fix.label.inputs),
					})),
			);
		},
		apply(host, diagnostic, fixId) {
			host.undoManager?.addTrackedOrigin(host.origin);
			host.undoManager?.stopCapturing();
			const text = host.ytext.toString();
			const { start, end } = diagnostic.anchor.offsets;
			const { status } = applyQuickFix({
				ytext: host.ytext,
				origin: host.origin,
				registry,
				lint,
				providerFor: lookup,
				context: context(),
				snapshot: {
					ruleId: diagnostic.ruleId,
					anchorText: text.slice(start, end),
				},
				fixId,
			});
			host.undoManager?.stopCapturing();
			return status;
		},
	};
}

/** The message that tells what a fix did. */
export function fixOutcomeMessage(
	status: ApplyOutcome["status"],
	label: string,
): string {
	switch (status) {
		case "applied":
			return m.lintentry_announce_fixed({ label });
		case "changed":
			return m.lintentry_announce_unavailable();
		default:
			return m.lintentry_announce_failed();
	}
}

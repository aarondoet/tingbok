/*
 * Plugin lint rules (§4.9, §4.12): runs the `check` functions of the enabled plugins for one scope and
 * checks what they return. A block-scope rule runs once per agenda block on that block's nodes, a
 * document-scope rule once on the combined tree; both see the same positions the core rules see.
 *
 * A rule is at fault when its `check` throws, returns something that is not a list of diagnostics, or
 * returns a diagnostic for another rule, for an instance the rule does not take, for an instance that
 * does not match the grammar, or with offsets outside the text. The host drops every diagnostic of
 * that rule in that run and reports `core/lint-crashed` naming the plugin and the rule, as it does for a
 * `lintBody` hook. A diagnostic keeps only what the host needs: its level comes from the declaration,
 * and a suppression is set later by the suppression pass, never by the plugin.
 *
 * Pure and isomorphic: the rules see the protocol, its type and a snapshot of their own settings, and
 * nothing else (no I/O, no clock, no state between calls).
 */
import type {
	Context,
	Diagnostic,
	LintRuleDef,
	PluginDiagnostic,
	ProtocolTree,
	RuleContext,
} from "@tingbok/plugin-sdk";
import type { Registration } from "./registry.ts";
import { parseRuleId } from "./diagnostics.ts";
import { lineAt } from "./fences.ts";
import { type CoreRule, coreRule } from "./rules.ts";

/** The lint rules run by one scope: a block's nodes, or the whole document. */
export type RuleScope = "block" | "document";

/**
 * What the plugin rules read beyond the text: the protocol and its type, and the settings snapshot of
 * each enabled plugin (its global and meeting-type values, never secret ones), keyed by plugin ID.
 */
export interface PluginRuleContext {
	readonly protocol: RuleContext["protocol"];
	readonly type: RuleContext["type"];
	readonly settings: Readonly<Record<string, unknown>>;
}

/** One scope of one lint run. */
export interface PluginRunInput {
	readonly registrations: readonly Registration[];
	readonly scope: RuleScope;
	/** The tree the rules read: a block's nodes as a root, or the combined document. */
	readonly tree: ProtocolTree;
	readonly text: string;
	/** Where a crash of a rule is anchored: the block's range, or the whole text. */
	readonly span: { readonly start: number; readonly end: number };
	readonly locale: Context["locale"];
	readonly timeZone: Context["timeZone"];
	readonly rules: PluginRuleContext;
	/** The people directory the rules read (the lint's own, shared with the core rules). */
	readonly directory: RuleContext["directory"];
	/** What the plugins gave for the lint, by plugin ID. */
	readonly data: RuleContext["data"];
}

const CRASHED = "core/lint-crashed";

/** The diagnostics of every plugin rule of one scope, in registration order. */
export function runPluginRules(input: PluginRunInput): Diagnostic[] {
	const out: Diagnostic[] = [];
	for (const { pluginId, contribution } of input.registrations) {
		for (const rule of contribution.lintRules ?? []) {
			if (
				rule.check !== undefined &&
				(rule.scope ?? "document") === input.scope
			) {
				out.push(...runRule(input, pluginId, rule));
			}
		}
	}
	return out;
}

/** One rule's run: its diagnostics checked and given the declared level, or one crash for the lot. */
function runRule(
	input: PluginRunInput,
	pluginId: string,
	rule: LintRuleDef,
): Diagnostic[] {
	const context: RuleContext = {
		locale: input.locale,
		timeZone: input.timeZone,
		protocol: input.rules.protocol,
		type: input.rules.type,
		settings: input.rules.settings[pluginId],
		directory: input.directory,
		data: input.data,
	};
	try {
		const found = (rule.check as NonNullable<LintRuleDef["check"]>)(
			input.tree,
			context,
		);
		return found.map((diagnostic) => declared(diagnostic, rule, input.text));
	} catch {
		return [crashed(pluginId, rule.id, input)];
	}
}

/**
 * The diagnostic as the host keeps it, or an error when it names a rule the plugin did not declare for
 * this instance, or has offsets outside the text. Aliases are for suppressions only: a diagnostic that
 * names one is a fault.
 */
function declared(
	diagnostic: PluginDiagnostic,
	rule: LintRuleDef,
	text: string,
): Diagnostic {
	const parsed = parseRuleId(diagnostic.ruleId);
	if (
		parsed === undefined ||
		parsed.base !== rule.id ||
		(parsed.instance !== undefined && rule.instances !== "dynamic")
	) {
		throw new Error(`undeclared rule ${diagnostic.ruleId}`);
	}
	const { start, end } = diagnostic.anchor.offsets;
	if (!(0 <= start && start <= end && end <= text.length)) {
		throw new Error(`anchor outside the text in ${diagnostic.ruleId}`);
	}
	// The lines come from the offsets, so a diagnostic cannot disagree with the text it is anchored to.
	return {
		ruleId: diagnostic.ruleId,
		level: rule.level,
		anchor: {
			startLine: lineAt(text, start),
			endLine: lineAt(text, end),
			offsets: { start, end },
		},
		message: diagnostic.message,
	};
}

/** The critical diagnostic that names a plugin and the rule of its fault. */
function crashed(
	pluginId: string,
	ruleId: string,
	input: PluginRunInput,
): Diagnostic {
	const { start, end } = input.span;
	const level = (coreRule(CRASHED) as CoreRule).level;
	return {
		ruleId: CRASHED,
		level,
		anchor: {
			startLine: lineAt(input.text, start),
			endLine: lineAt(input.text, end),
			offsets: { start, end },
		},
		message: {
			key: "diagnostic_lint_crashed",
			inputs: { plugin: pluginId, check: ruleId },
		},
	};
}

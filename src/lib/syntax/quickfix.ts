/*
 * Quick fixes: the host's side of the contract. A rule's `quickFixes` lists the fixes
 * for one diagnostic; `applyQuickFix` applies the one the user chose to a Yjs text.
 *
 * Applying lints the current text again and re-runs the rule's provider for the diagnostic with the
 * same rule and anchor text. When the diagnostic or the fix with the chosen `id` is gone, nothing is
 * written and the outcome says so. A provider that throws counts as returning no fixes; an `apply`
 * that throws, or an edit the nesting rules refuse, leaves the text as it was.
 *
 * Pure apart from the one structured edit: the functions here read the text they are given.
 */
import type {
	Diagnostic,
	ProtocolTree,
	QuickFix,
	QuickFixContext,
} from "@tingbok/plugin-sdk";
import type { Root } from "mdast";
import { type LintOptions, lintRoot } from "./lint.ts";
import { parse } from "./parse.ts";
import { applyStructuredEdit } from "./edit.ts";
import type { SyntaxRegistry } from "./registry.ts";

/** A rule's `quickFixes`, as the host calls it. */
export type QuickFixProvider = (
	diagnostic: Diagnostic,
	tree: ProtocolTree,
	ctx: QuickFixContext,
) => QuickFix[];

/**
 * The fixes a provider offers for one diagnostic. A provider that throws, or returns something that
 * is not a list, offers none (fail closed).
 */
export function quickFixesOf(
	provider: QuickFixProvider | undefined,
	diagnostic: Diagnostic,
	tree: ProtocolTree,
	ctx: QuickFixContext,
): QuickFix[] {
	if (provider === undefined) {
		return [];
	}
	try {
		const fixes = provider(diagnostic, tree, ctx);
		return Array.isArray(fixes) ? fixes : [];
	} catch {
		return [];
	}
}

/**
 * What the user saw when the menu opened: the rule of the diagnostic and the text it is anchored on.
 * Another user may have edited the text meanwhile, so the diagnostic is matched by these two.
 */
export interface QuickFixSnapshot {
	readonly ruleId: string;
	readonly anchorText: string;
}

/** The result of applying a fix. Nothing is written unless the status is `applied`. */
export type ApplyOutcome =
	/** The fix was applied as one structured edit. */
	| { readonly status: "applied" }
	/** The diagnostic or the fix with that ID no longer exists: the problem has changed. */
	| { readonly status: "changed" }
	/** The fix threw or the nesting rules refused the edit: the text is unchanged. */
	| { readonly status: "failed" };

/** What applying takes besides the text: the lint options, the provider lookup and the context. */
export interface ApplyQuickFixInput {
	/** The Yjs text of the protocol. Its `origin` marks the write as the acting user's. */
	readonly ytext: Parameters<typeof applyStructuredEdit>[0];
	readonly origin: unknown;
	readonly registry: SyntaxRegistry;
	/** The lint options of the protocol, as the editor lints it. */
	readonly lint: LintOptions;
	/** The provider of a rule ID, core or plugin; `undefined` for a rule with no fixes. */
	readonly providerFor: (ruleId: string) => QuickFixProvider | undefined;
	readonly context: QuickFixContext;
	readonly snapshot: QuickFixSnapshot;
	readonly fixId: string;
}

/** The text a diagnostic is anchored on. */
function anchorTextOf(text: string, diagnostic: Diagnostic): string {
	return text.slice(
		diagnostic.anchor.offsets.start,
		diagnostic.anchor.offsets.end,
	);
}

/**
 * Applies one quick fix to the text. Lints and re-runs the provider first; only a fix that is still
 * offered for the same diagnostic is applied, as one structured edit with the user's origin.
 */
export function applyQuickFix(input: ApplyQuickFixInput): ApplyOutcome {
	const text = input.ytext.toString();
	const tree = parse(text, input.registry.parseOptions);
	const matches = lintRoot(tree, text, input.lint).filter(
		(diagnostic) =>
			diagnostic.ruleId === input.snapshot.ruleId &&
			anchorTextOf(text, diagnostic) === input.snapshot.anchorText,
	);
	let chosen: QuickFix | undefined;
	for (const diagnostic of matches) {
		const fixes = quickFixesOf(
			input.providerFor(diagnostic.ruleId),
			diagnostic,
			tree as unknown as ProtocolTree,
			input.context,
		);
		chosen = fixes.find((fix) => fix.id === input.fixId);
		if (chosen !== undefined) {
			break;
		}
	}
	if (chosen === undefined) {
		return { status: "changed" };
	}
	const fix = chosen;
	try {
		applyStructuredEdit(
			input.ytext,
			(current) =>
				(fix.apply(current as unknown as ProtocolTree, input.context) ??
					undefined) as unknown as Root | undefined,
			input.origin,
			input.registry,
		);
	} catch {
		return { status: "failed" };
	}
	return { status: "applied" };
}

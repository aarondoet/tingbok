/*
 * Where the documentation of a lint rule is: one page, `/docs/diagnostics`, with one anchor per rule.
 * The page and its anchors are generated from the core catalogue (`docs/<locale>/diagnostics.md`).
 */
import { ruleAnchor } from "#lib/syntax/rule-docs.ts";

/** The address of a rule's documentation: `core/image-alt` is `/docs/diagnostics#core-image-alt`. */
export function ruleHelpHref(ruleId: string): string {
	return `/docs/diagnostics#${ruleAnchor(ruleId)}`;
}

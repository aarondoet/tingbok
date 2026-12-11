/*
 * Where the documentation of a lint rule is. The page is written with the rule documentation (P4-20);
 * until then the link leads to the docs route for the rule's ID.
 */

/** The path of a rule's documentation: `core/image-alt` is `/docs/rules/core-image-alt`. */
export function ruleHelpHref(ruleId: string): string {
	return `/docs/rules/${ruleId.replace(/[/:]/gu, "-")}`;
}

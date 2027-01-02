/*
 * How a suppression comment (`<!-- lint-ignore … -->`) is told from other HTML. Apart from the parser
 * (suppression.ts), which reads YAML: the pages that show a protocol need only this.
 *
 * Pure and isomorphic: no I/O, no `Date`, no globals.
 */
import type { Attributes } from "./attributes.ts";

/** A node as this module reads it: the fields of the mdast nodes it uses. */
export interface Loose {
	type: string;
	value?: string;
	children?: Loose[];
	position?: {
		start: { line: number; offset?: number };
		end: { offset?: number };
	};
	attributes?: Attributes;
	[field: string]: unknown;
}

/** The start of a suppression comment (inline HTML): `<!--`, optional spaces, the keyword. */
const COMMENT_START = /^<!--\s*lint-ignore(?![\w-])/u;

/** Whether an inline HTML value starts a suppression comment (so a comment of another kind is not one). */
export function isSuppressionHtml(value: string): boolean {
	return COMMENT_START.test(value);
}

/** Whether a node is an inline HTML node that starts a suppression comment. */
export function isSuppressionNode(node: Loose): boolean {
	return node.type === "html" && isSuppressionHtml(node.value as string);
}

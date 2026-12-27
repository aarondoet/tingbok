/* Nodes a plugin returns to show something in a protocol. Pure and isomorphic. */
import type { SyntaxNode } from "./types.ts";

/**
 * A link with `text`, for example what `Identity.resolve` answers for a reference `[[T-17]]`. The app leaves
 * the link out for readers outside it (the public page and the PDF) when `href` is an address of the app.
 */
export function referenceLink(text: string, href: string): SyntaxNode {
	return {
		type: "link",
		access: "public",
		url: href,
		children: [{ type: "text", access: "public", value: text }],
	};
}

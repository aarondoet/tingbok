/*
 * The agenda items of a protocol as plain text for a language model. It is written from the parsed protocol, where every
 * node says whether it is internal, and not cut out of the text, so an internal part cannot slip in. Pure.
 */
import type { SyntaxNode, SyntaxRoot } from "@tingbok/plugin-sdk";
import { BLOCK_LANG } from "./types.ts";

/** An agenda item: its own title, also of an internal one, and what stands below it. */
export type Item = { title: string; internal: boolean; notes: string };

const INLINE = new Set([
	"text",
	"emphasis",
	"strong",
	"delete",
	"link",
	"inlineCode",
	"break",
]);

/** The values of a block's front matter that somebody can read, without its number. */
function factsOf(node: SyntaxNode): string[] {
	const { data } = (node["frontMatter"] ?? {}) as { data?: object };
	return Object.entries(data ?? {}).flatMap(([key, value]) =>
		key !== "id" && (typeof value === "string" || typeof value === "number")
			? [`${key}: ${value}`]
			: [],
	);
}

function textOf(node: SyntaxNode, withInternal: boolean): string {
	if (node.access !== "public" && !withInternal) return "";
	// What a model wrote is not a note, and nobody has checked it yet.
	if (node.type === "block" && node["lang"] === BLOCK_LANG) return "";
	if (node.type === "break") return "\n";
	const own =
		typeof node["value"] === "string" &&
		["text", "inlineCode", "code"].includes(node.type)
			? node["value"]
			: "";
	const children = node.children ?? [];
	const areInline = children.every(({ type }) => INLINE.has(type));
	const below = children
		.map((child) => textOf(child, withInternal))
		.filter((text) => text !== "")
		.join(areInline ? "" : "\n");
	const text = [...factsOf(node), own, below].filter(Boolean).join("\n");
	return node.type === "listItem" && text !== ""
		? `- ${text.replaceAll("\n", "\n  ")}`
		: text;
}

/**
 * The items of the agenda, in the order of `ctx.protocols.readAgenda`. The notes of a public item leave out its internal
 * parts, because what is written from them goes into the public text.
 */
export function itemsOf(tree: SyntaxRoot): Item[] {
	const items: (Item & { parts: string[] })[] = [];
	for (const node of tree.children) {
		if (node.type === "heading" && node["depth"] === 2) {
			items.push({
				title: textOf(node, true).trim(),
				internal: node.access !== "public",
				notes: "",
				parts: [],
			});
			continue;
		}
		const item = items.at(-1);
		item?.parts.push(textOf(node, item.internal).trim());
	}
	return items.map(({ parts, ...item }) => ({
		...item,
		notes: parts.filter((text) => text !== "").join("\n\n"),
	}));
}

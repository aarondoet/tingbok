/*
 * Renders a documentation page with the pipeline of the protocol preview (`editor/preview/render.ts`): Markdown
 * to a sanitised tree, which `HastNodes` shows. The headings get their shared anchors, the links their
 * addresses in the app, and the search its text by section.
 *
 * Pure.
 */
import type { Element, RootContent as HastContent, Text } from "hast";
import { nodesOf } from "#lib/editor/preview/render.ts";
import {
	type DocHeading,
	headingsOf,
	isTitle,
	parseDoc,
	sharedAnchors,
} from "./source.ts";

/** The nodes of a page: the sanitiser leaves elements and text. */
type Shown = Element | Text;

/** A heading with its anchor. */
export interface DocAnchor extends DocHeading {
	readonly id: string;
}

/** The text under one heading (or before the first one), for the search. */
export interface DocSection {
	readonly heading?: DocAnchor;
	readonly text: string;
}

export interface RenderedDoc {
	readonly nodes: HastContent[];
	readonly headings: readonly DocAnchor[];
	readonly sections: readonly DocSection[];
}

/** A copy of a node with what the page shows only: no source positions, and the links resolved. */
function clean(node: Shown, resolve: (href: string) => string): Shown {
	if (node.type === "text") return { type: "text", value: node.value };
	const properties = { ...node.properties };
	if (node.tagName === "a") {
		properties.href = resolve(String(properties.href ?? ""));
	}
	return {
		type: "element",
		tagName: node.tagName,
		properties,
		children: (node.children as Shown[]).map((child) => clean(child, resolve)),
	};
}

const INLINE = new Set(["a", "code", "del", "em", "span", "strong"]);

/** The text of a node; blocks (a paragraph, a cell, a list item) are kept apart with a space. */
function plain(node: Shown): string {
	if (node.type === "text") return node.value;
	const text = (node.children as Shown[]).map(plain).join("");
	return INLINE.has(node.tagName) ? text : `${text} `;
}

/** Renders a page's body. `reference` holds the headings of the English version, whose anchors are used. */
export function renderDoc(
	body: string,
	{
		reference,
		resolve,
	}: {
		reference: readonly DocHeading[];
		resolve: (href: string) => string;
	},
): RenderedDoc {
	const tree = parseDoc(body);
	const own = headingsOf(tree);
	const ids = sharedAnchors(own, reference);
	const headings = own.map((heading, index) => ({
		...heading,
		id: ids[index]!,
	}));
	const nodes: HastContent[] = [];
	const sections: { heading?: DocAnchor; text: string }[] = [{ text: "" }];
	let next = 0;
	for (const node of tree.children) {
		if (isTitle(node)) continue;
		const rendered = (nodesOf(node) as Shown[]).map((child) =>
			clean(child, resolve),
		);
		if (node.type === "heading") {
			const heading = headings[next++]!;
			(rendered[0] as Element).properties.id = heading.id;
			sections.push({ heading, text: "" });
		} else {
			sections.at(-1)!.text += rendered.map(plain).join("");
		}
		nodes.push(...rendered);
	}
	return {
		nodes,
		headings,
		sections: sections.map((section) => ({
			...section,
			text: section.text.replace(/\s+/g, " ").trim(),
		})),
	};
}

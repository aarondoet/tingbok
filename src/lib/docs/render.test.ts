import type { RootContent } from "hast";
import { describe, expect, it } from "vitest";
import { renderDoc } from "./render.ts";

const render = (
	body: string,
	reference: { level: number; text: string }[] = [],
) => renderDoc(body, { reference, resolve: (href) => `to:${href}` });

/** The nodes as HTML-like text, to compare a tree at a glance. */
function show(nodes: readonly RootContent[]): string {
	return nodes
		.map((node) => {
			if (node.type === "text") return node.value;
			if (node.type !== "element") return `?${node.type}`;
			const attributes = Object.entries(node.properties)
				.map(([name, value]) => ` ${name}=${String(value)}`)
				.join("");
			return `<${node.tagName}${attributes}>${show(node.children)}</${node.tagName}>`;
		})
		.join("");
}

describe("renderDoc", () => {
	it("leaves out the title and gives the headings the anchors of the reference", () => {
		const doc = render("# Webhooks\n\nText\n\n## Ereignisse\n\n### Signieren", [
			{ level: 2, text: "Events" },
			{ level: 3, text: "Signing" },
		]);
		expect(show(doc.nodes)).toBe(
			"<p>Text</p><h2 id=events>Ereignisse</h2><h3 id=signing>Signieren</h3>",
		);
		expect(doc.headings).toEqual([
			{ level: 2, text: "Ereignisse", id: "events" },
			{ level: 3, text: "Signieren", id: "signing" },
		]);
	});

	it("resolves the links, and drops an address that is not safe", () => {
		expect(show(render("[a](a.md#b) [x](javascript:alert(1))").nodes)).toBe(
			"<p><a href=to:a.md#b>a</a> <a href=to:>x</a></p>",
		);
	});

	it("shows a block's example as code, and leaves out HTML tags and comments", () => {
		const { nodes } = render(
			"```todo\nCall\n```\n\n<!-- note -->\n\n<script>alert(1)</script>\n\na <b>b</b>",
		);
		const html = show(nodes);
		expect(html).toContain("Call");
		expect(html).toContain("<pre>");
		expect(html).toContain("<p>a b</p>");
		expect(html).not.toMatch(/note|script|alert/);
	});

	it("holds no source positions", () => {
		expect(JSON.stringify(render("a [b](c)\n\n## D").nodes)).not.toContain(
			"position",
		);
	});

	it("collects the text of each section for the search, with blocks kept apart", () => {
		const { sections } = render(
			"Intro **bold** word.\n\n## Fields\n\n- one\n- two\n\n| a | b |\n| - | - |\n| c | d |\n\n## Empty",
		);
		expect(sections).toEqual([
			{ text: "Intro bold word." },
			{
				heading: { level: 2, text: "Fields", id: "fields" },
				text: "one two a b c d",
			},
			{ heading: { level: 2, text: "Empty", id: "empty" }, text: "" },
		]);
	});
});

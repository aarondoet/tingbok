import { expect, it } from "vitest";
import type { MarkupPart } from "./runtime.ts";
import { toTree } from "./tree.ts";

const open = (name: string, options = {}): MarkupPart => ({
	type: "markup",
	kind: "open",
	name,
	options,
});
const close = (name: string): MarkupPart => ({
	type: "markup",
	kind: "close",
	name,
	options: {},
});

it("nests parts between open and close tags", () => {
	expect(
		toTree([
			"Read ",
			open("link", { href: "/docs" }),
			"the ",
			open("b"),
			"docs",
			close("b"),
			close("link"),
			{ type: "markup", kind: "standalone", name: "br", options: {} },
		]),
	).toEqual([
		"Read ",
		{
			name: "link",
			options: { href: "/docs" },
			children: ["the ", { name: "b", options: {}, children: ["docs"] }],
		},
		{ name: "br", options: {}, children: null },
	]);
});

it("ignores a stray close tag", () => {
	expect(toTree(["a", close("b"), "c"])).toEqual(["a", "c"]);
});

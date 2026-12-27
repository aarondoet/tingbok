import { describe, expect, it, vi } from "vitest";
import type { SyntaxNode, SyntaxRoot } from "@tingbok/plugin-sdk";
import { Temporal } from "#lib/time/temporal.ts";
import { parse } from "./parse.ts";
import { createSyntaxRegistry } from "./registry.ts";
import { transformed } from "./transforms.ts";

const context = { locale: "en", timeZone: "UTC" };
const treeOf = (text: string) => parse(text) as unknown as SyntaxRoot;
type Transform = (tree: SyntaxRoot, ctx: typeof context) => void;
const registryOf = (...plugins: [string, ...Transform[]][]) =>
	createSyntaxRegistry(
		plugins.map(([pluginId, ...transforms]) => ({
			pluginId,
			contribution: { transforms },
		})),
	);
const append =
	(value: string): Transform =>
	(tree) =>
		tree.children[0]!.children!.push({
			type: "text",
			access: "public",
			value,
		} satisfies SyntaxNode);
const words = (tree: SyntaxRoot) =>
	tree.children[0]!.children!.map((node) => node.value).join("");

describe("transformed", () => {
	it("runs the plugins' passes in order on a copy, with the reader's locale and zone", () => {
		const tree = treeOf("One");
		const seen: unknown[] = [];
		const result = transformed(
			tree,
			registryOf(
				["test:a", append(" two"), (_, ctx) => seen.push(ctx)],
				["test:b", append(" three")],
			),
			context,
		);
		expect(words(result)).toBe("One two three");
		expect(words(tree)).toBe("One");
		expect(seen).toEqual([context]);
	});

	it("returns the tree itself when no plugin brings a pass", () => {
		const tree = treeOf("One");
		expect(transformed(tree, createSyntaxRegistry([]), context)).toBe(tree);
	});

	it("shares values that are not plain data", () => {
		const day = Temporal.PlainDate.from("2026-01-01");
		const tree = treeOf("One");
		tree.children[0]!.day = day;
		tree.children[0]!.none = null;
		const result = transformed(
			tree,
			registryOf(["test:a", append("")]),
			context,
		);
		expect(result.children[0]).not.toBe(tree.children[0]);
		expect(result.children[0]!.day).toBe(day);
		expect(result.children[0]!.none).toBeNull();
	});

	it("leaves out the passes of a plugin that fails, and keeps the others", () => {
		const report = vi.fn();
		const failure = new Error("boom");
		const result = transformed(
			treeOf("One"),
			registryOf(
				[
					"test:a",
					append(" lost"),
					() => {
						throw failure;
					},
				],
				["test:b", append(" kept")],
			),
			context,
			report,
		);
		expect(words(result)).toBe("One kept");
		expect(report.mock.calls).toEqual([["test:a", failure]]);
	});

	it.each<[string, Transform]>([
		["adds", (tree) => tree.children.push({ type: "text", access: "public" })],
		["removes", (tree) => tree.children.pop()],
		["moves", (tree) => tree.children.reverse()],
		["retypes", (tree) => (tree.children[0]!.type = "heading")],
	])("refuses a pass that %s top-level nodes", (_, transform) => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		const tree = treeOf("One\n\nTwo");
		expect(transformed(tree, registryOf(["test:a", transform]), context)).toBe(
			tree,
		);
		expect(log).toHaveBeenCalledWith(
			"The syntax contribution of test:a failed:",
			expect.objectContaining({
				message: expect.stringContaining("must not add, remove") as string,
			}),
		);
		log.mockRestore();
	});
});

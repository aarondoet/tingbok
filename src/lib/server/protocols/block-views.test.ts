import type { PluginId, ViewDefinition } from "@tingbok/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import type { BlockItem, OutlineItem } from "#lib/protocols/outline.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { type BlockViewDeps, loadBlockViews } from "./block-views.ts";

const block = (lang: string, body: string): BlockItem => ({
	kind: "block",
	plugin: "acme:notes" as PluginId,
	lang,
	attributes: { of: body },
	body,
});
const section = (...items: OutlineItem[]): OutlineItem => ({
	kind: "section",
	level: 2,
	title: "Item",
	open: true,
	items,
});

const PAGE = {
	protocolId: "p-1",
	version: "public",
	actor: { kind: "anonymous" },
} as const;

/** The loaders by block type, and what the page's load reports. */
function setup(
	loaders: Record<string, ViewDefinition["load"]>,
	timeoutMs?: number,
) {
	const warn = vi.fn();
	const actors: unknown[] = [];
	const deps: BlockViewDeps = {
		view: (_plugin, lang) =>
			loaders[lang] === undefined ? undefined : { load: loaders[lang] },
		run: (actor, fn) => {
			actors.push(actor);
			return fn();
		},
		warn,
		timeoutMs,
	};
	return { deps, warn, actors };
}

describe("loadBlockViews", () => {
	it("asks a loader once for all blocks of its type, for the reader, and gives each block its data", async () => {
		const load = vi.fn<ViewDefinition["load"]>(async ({ blocks }) =>
			blocks.map(({ body }) => ({ title: body })),
		);
		const { deps, warn, actors } = setup({ note: load });
		const first = block("note", "one");
		const second = block("note", "two");
		await loadBlockViews(
			deps,
			[
				first,
				section(
					{ kind: "heading", level: 5, title: "x" },
					section({ kind: "internal", items: [second] }),
				),
			],
			PAGE,
		);
		expect(load).toHaveBeenCalledTimes(1);
		expect(load).toHaveBeenCalledWith({
			protocolId: "p-1",
			version: "public",
			blocks: [
				{ attributes: { of: "one" }, body: "one" },
				{ attributes: { of: "two" }, body: "two" },
			],
		});
		expect(actors).toEqual([{ kind: "anonymous" }]);
		expect(first.data).toEqual({ title: "one" });
		expect(second.data).toEqual({ title: "two" });
		expect(warn).not.toHaveBeenCalled();
	});

	it("leaves a block whose plugin defines no loader as it is", async () => {
		const { deps } = setup({});
		const only = block("note", "one");
		await loadBlockViews(deps, [only], PAGE);
		expect(only).toEqual(block("note", "one"));
	});

	it.each<[string, ViewDefinition["load"]]>([
		[
			"fails",
			async () => {
				throw new Error("no database");
			},
		],
		["answers too few blocks", async () => []],
		["answers nothing", (async () => undefined) as never],
		["answers what cannot be sent", async () => [() => "a function"]],
		["takes too long", () => new Promise(() => {})],
	])(
		"shows the blocks in their plain form when the loader %s, and the others with their view",
		async (_what, load) => {
			const { deps, warn } = setup(
				{
					bad: load,
					good: async () => [Temporal.PlainDate.from("2026-12-24")],
				},
				20,
			);
			const bad = block("bad", "one");
			const good = block("good", "two");
			await loadBlockViews(deps, [bad, good], PAGE);
			expect(bad).toMatchObject({ plain: true });
			expect(bad).not.toHaveProperty("data");
			expect(good.data).toEqual(Temporal.PlainDate.from("2026-12-24"));
			expect(warn).toHaveBeenCalledExactlyOnceWith({
				plugin: "acme:notes",
				lang: "bad",
				err: expect.any(Error),
			});
		},
	);

	it("answers a text that changes with the data, for the validator of the page", async () => {
		const textOf = (data: unknown) =>
			loadBlockViews(
				setup({ note: async () => [data] }).deps,
				[block("note", "one")],
				PAGE,
			);
		// JSON alone would write both of these as `{}`.
		expect(await textOf(new Map([["a", 1]]))).not.toBe(
			await textOf(new Map([["a", 2]])),
		);
		expect(await textOf({ a: 1 })).toBe(await textOf({ a: 1 }));
	});
});

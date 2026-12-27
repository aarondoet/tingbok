/*
 * The data of the plugins' blocks where a protocol is read (ADR 0083). The view of a block is a component that
 * is rendered on the server, so its data has to be there before: each plugin's loader is asked once per
 * block type, with all blocks of that type, for whoever reads the page. A loader that fails, takes too long or
 * answers something that cannot be sent leaves its blocks without a view: the page shows their plain form.
 */
import { stringify } from "devalue";
import type { PluginId, ViewBlock, ViewDefinition } from "@tingbok/plugin-sdk";
import type { BlockItem, OutlineItem } from "#lib/protocols/outline.ts";
import { transport } from "../../../hooks.ts";
import type { Actor } from "../permissions/types.ts";

/** How long a page waits for one loader. */
export const VIEW_TIMEOUT_MS = 3_000;

export type BlockViewDeps = {
	/** The loader of a plugin's block type, when the plugin runs and defines one. */
	view(plugin: PluginId, lang: string): ViewDefinition | undefined;
	/** Runs a loader for whoever reads the page. */
	run<T>(actor: Actor, fn: () => Promise<T>): Promise<T>;
	/** Reports a loader that did not answer as it should. */
	warn(details: { plugin: string; lang: string; err: unknown }): void;
	timeoutMs?: number;
};

export type BlockViewPage = {
	protocolId: string;
	version: "public" | "internal";
	actor: Actor;
};

const encoders = Object.fromEntries(
	Object.entries(transport).map(([name, { encode }]) => [name, encode]),
);

/** The blocks of an outline, in the order of the text. */
function blocksOf(items: readonly OutlineItem[]): BlockItem[] {
	return items.flatMap((item) => {
		if (item.kind === "block") return [item];
		return "items" in item ? blocksOf(item.items) : [];
	});
}

async function withTimeout<T>(run: Promise<T>, ms: number): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			run,
			new Promise<never>((_, reject) => {
				timer = setTimeout(
					() => reject(new Error(`no answer within ${ms} ms`)),
					ms,
				);
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
}

/**
 * Gives each block of the outline its data (`view.data`), in place. A block type without a loader gets none and
 * keeps its view. Answers the data as text, for the page's validator.
 */
export async function loadBlockViews(
	deps: BlockViewDeps,
	outline: readonly OutlineItem[],
	{ protocolId, version, actor }: BlockViewPage,
): Promise<string> {
	const types = Map.groupBy(
		blocksOf(outline),
		(block) => `${block.plugin}\n${block.lang}`,
	);
	const loaded = await Promise.all(
		[...types.values()].map(async (blocks) => {
			const { plugin, lang } = blocks[0]!;
			const definition = deps.view(plugin, lang);
			if (definition === undefined) return "";
			const request = blocks.map(({ attributes, body }): ViewBlock => ({
				attributes,
				body,
			}));
			try {
				const data = await withTimeout(
					deps.run(actor, async () =>
						definition.load({ protocolId, version, blocks: request }),
					),
					deps.timeoutMs ?? VIEW_TIMEOUT_MS,
				);
				if (data.length !== blocks.length) {
					throw new Error(`${data.length} answers for ${blocks.length} blocks`);
				}
				// What cannot be sent to the browser would fail the whole page later.
				const text = stringify(data, encoders);
				for (const [i, block] of blocks.entries()) block.data = data[i];
				return text;
			} catch (err) {
				deps.warn({ plugin, lang, err });
				for (const block of blocks) block.plain = true;
				return "plain";
			}
		}),
	);
	return JSON.stringify(loaded);
}

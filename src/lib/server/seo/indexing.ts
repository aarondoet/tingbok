/*
 * Whether search engines may index a page (§10.9, D19). Three levels, the most specific explicit
 * value wins: the protocol's setting, then its meeting type's, then the instance's (`SEO_NOINDEX`).
 * The `seo.indexing` resolve hook is asked with that result and may override it in either
 * direction. Private responses never come here: they are always noindex.
 */
import type { SeoPageRef } from "@tingbok/plugin-sdk";
import type { CoreHooks } from "../hook-points.ts";

export type IndexingSetting = "inherit" | "index" | "noindex";
export type CoreSource = "instance" | "type" | "protocol";
export type IndexingSource = CoreSource | "plugin";
export type Indexing = { index: boolean; source: IndexingSource };

/** The levels of one page: `noindex` is the instance default (`SEO_NOINDEX`, unset is `false`). */
export type IndexingLevels = {
	protocol?: IndexingSetting;
	type?: IndexingSetting;
	instanceNoindex: boolean;
};

/** The core answer, before the hook. */
export function resolveIndexing(
	levels: IndexingLevels,
): Indexing & { source: CoreSource } {
	if (levels.protocol !== undefined && levels.protocol !== "inherit") {
		return { index: levels.protocol === "index", source: "protocol" };
	}
	if (levels.type !== undefined && levels.type !== "inherit") {
		return { index: levels.type === "index", source: "type" };
	}
	return { index: !levels.instanceNoindex, source: "instance" };
}

/** The decision after the plugins' `seo.indexing` hook: the first answer wins and the source becomes `plugin`. */
export async function resolveIndexingWithHook(
	hooks: CoreHooks,
	page: SeoPageRef,
	levels: IndexingLevels,
): Promise<Indexing> {
	const core = resolveIndexing(levels);
	const answer = await hooks.run("seo.indexing", { page, core });
	if (answer === undefined) return core;
	return { index: answer === "index", source: "plugin" };
}

/** The robots directives of a decision: noindex always forces `noindex, nofollow`. */
export function robotsValue(
	indexing: Pick<Indexing, "index">,
	extra: { follow: boolean; extra: readonly string[] } = {
		follow: true,
		extra: [],
	},
): string {
	if (!indexing.index) return "noindex, nofollow";
	return ["index", extra.follow ? "follow" : "nofollow", ...extra.extra].join(
		", ",
	);
}

/** The directive of every private response. */
export const PRIVATE_ROBOTS = "noindex, nofollow";

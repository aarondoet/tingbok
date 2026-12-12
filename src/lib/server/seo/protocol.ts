/*
 * The indexing decision of a protocol: its own setting, its meeting type's, the instance default
 * and the plugins' `seo.indexing` hook, for the page, its downloads and the sitemap alike.
 */
import type { Database } from "../db/client.ts";
import type { CoreHooks } from "../hook-points.ts";
import {
	PRIVATE_ROBOTS,
	resolveIndexingWithHook,
	robotsValue,
	type Indexing,
} from "./indexing.ts";

export type ProtocolIndexingDeps = {
	database: Database;
	hooks: CoreHooks;
	/** `SEO_NOINDEX`: the instance default (unset is `false`). */
	instanceNoindex: boolean;
};

/** The decision for a protocol row that is already loaded (with its type's setting). */
export function indexingOfRow(
	deps: Pick<ProtocolIndexingDeps, "hooks" | "instanceNoindex">,
	row: {
		id: string;
		typeId: string;
		indexing: "inherit" | "index" | "noindex";
	},
	typeIndexing: "inherit" | "index" | "noindex",
): Promise<Indexing> {
	return resolveIndexingWithHook(
		deps.hooks,
		{ kind: "protocol", protocolId: row.id, typeId: row.typeId },
		{
			protocol: row.indexing,
			type: typeIndexing,
			instanceNoindex: deps.instanceNoindex,
		},
	);
}

/** The decision for a protocol by id; `undefined` when there is no such protocol. */
export async function indexingOfProtocol(
	deps: ProtocolIndexingDeps,
	protocolId: string,
): Promise<Indexing | undefined> {
	const row = await deps.database.query.protocol.findFirst({
		columns: { id: true, typeId: true, indexing: true },
		where: { id: protocolId },
		with: { type: { columns: { indexing: true } } },
	});
	if (row === undefined) return undefined;
	return indexingOfRow(deps, row, row.type.indexing);
}

/** The decision for a protocol by slug; `undefined` when there is no such protocol. */
export async function indexingOfSlug(
	deps: ProtocolIndexingDeps,
	slug: string,
): Promise<Indexing | undefined> {
	const row = await deps.database.query.protocol.findFirst({
		columns: { id: true, typeId: true, indexing: true },
		where: { slug },
		with: { type: { columns: { indexing: true } } },
	});
	if (row === undefined) return undefined;
	return indexingOfRow(deps, row, row.type.indexing);
}

/**
 * The `X-Robots-Tag` of a download of a protocol. Only an anonymous request for the public version
 * can be a crawler, so it carries the protocol's decision; every other reader gets noindex.
 */
export function downloadRobots(
	anonymous: boolean,
	indexing: Indexing | undefined,
): string {
	return anonymous && indexing !== undefined
		? robotsValue(indexing)
		: PRIVATE_ROBOTS;
}

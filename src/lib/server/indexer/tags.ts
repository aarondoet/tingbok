/*
 * The `#tag` names of protocols: written by the indexer with the protocol's agenda, and read for the
 * editors' tag completion through the policy's filter, so a reader sees the tags of the meeting types
 * they may read internally and nothing else.
 */
import { asc, eq } from "drizzle-orm";
import type { Database, Transaction } from "../db/client.ts";
import { protocol, protocolTag } from "../db/schema/index.ts";
import { filterCondition } from "../permissions/filter.ts";
import type { Policy } from "../permissions/policy.ts";
import type { Actor } from "../permissions/types.ts";

/** The most tags the completion offers: a list of names, not an archive of them. */
export const TAG_COMPLETION_LIMIT = 500;

/** Replaces a protocol's tags; runs in the indexer's transaction, next to the agenda. */
export async function replaceProtocolTags(
	tx: Transaction,
	protocolId: string,
	tags: readonly string[],
): Promise<void> {
	await tx.delete(protocolTag).where(eq(protocolTag.protocolId, protocolId));
	if (tags.length > 0) {
		await tx
			.insert(protocolTag)
			.values(tags.map((tag) => ({ protocolId, tag })));
	}
}

/**
 * The distinct tags of the protocols the actor may read internally, sorted by name and capped. A tag
 * used only by protocols of other types, or by none the actor may read, is not returned.
 */
export async function readableTags(
	database: Database,
	policy: Policy,
	actor: Actor,
	limit = TAG_COMPLETION_LIMIT,
): Promise<string[]> {
	const rows = await database
		.selectDistinct({ tag: protocolTag.tag })
		.from(protocolTag)
		.innerJoin(protocol, eq(protocol.id, protocolTag.protocolId))
		.where(
			filterCondition(policy.filter(actor, "core:protocol.read-internal"), {
				typeId: protocol.typeId,
				published: eq(protocol.status, "published"),
			}),
		)
		.orderBy(asc(protocolTag.tag))
		.limit(limit);
	return rows.map((row) => row.tag);
}

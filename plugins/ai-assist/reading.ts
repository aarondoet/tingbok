/* A protocol with what the plugin holds about it: its agenda items, and the passages of its recordings in order. */
import type { PluginDb, ServerContext } from "@tingbok/plugin-sdk";
import { and, asc, eq, inArray } from "drizzle-orm";
import { type Item, itemsOf } from "./notes.ts";
import { passage, recording, start, type StoredPassage } from "./schema.ts";

/** An agenda item. `title` is its own, `publicTitle` what every reader sees; with the anchor the latter names it. */
export type AgendaItem = Item & { anchor: string; publicTitle: string };

/** The agenda, with notes that may hold internal parts. Empty for a protocol that is gone. */
export async function agendaOf(
	{ protocols }: Pick<ServerContext, "protocols">,
	protocolId: string,
): Promise<AgendaItem[]> {
	const [agenda, tree] = await Promise.all([
		protocols.readAgenda(protocolId),
		protocols.readTree(protocolId, { version: "internal" }),
	]);
	if (agenda === undefined || tree === undefined) return [];
	const items = itemsOf(tree);
	// Somebody may write between the two readings: an item that is not the same in both is left out.
	return agenda.flatMap(({ position, anchor, title, internal }) => {
		const item = items[position];
		return item?.internal === internal && (internal || item.title === title)
			? [{ ...item, anchor, publicTitle: title }]
			: [];
	});
}

/** The item that was noted down with an anchor and a title. Either may have changed since, but not both. */
export function findItem(
	items: readonly AgendaItem[],
	{ anchor, title }: { anchor: string; title: string },
): AgendaItem | undefined {
	const same = items.filter(({ publicTitle }) => publicTitle === title);
	return (
		same.find((item) => item.anchor === anchor) ??
		(title !== "" && same.length === 1 ? same[0] : undefined)
	);
}

export const passageId = ({
	recordingId,
	part,
	place,
}: Pick<StoredPassage, "recordingId" | "part" | "place">): string =>
	`${recordingId}/${part}/${place}`;

/** All passages of a protocol, the recordings in the order in which they were uploaded. */
export async function passagesOf(
	db: PluginDb,
	protocolId: string,
): Promise<StoredPassage[]> {
	const rows = await db
		.select({ passage })
		.from(passage)
		.innerJoin(recording, eq(recording.id, passage.recordingId))
		.where(eq(recording.protocolId, protocolId))
		.orderBy(
			asc(recording.createdAt),
			asc(recording.id),
			asc(passage.part),
			asc(passage.place),
		);
	return rows.map((row) => row.passage);
}

/** Where the items begin: by anchor, the index of the passage. */
export async function startsOf(
	db: PluginDb,
	{
		protocolId,
		items,
		passages,
	}: {
		protocolId: string;
		items: readonly AgendaItem[];
		passages: readonly StoredPassage[];
	},
): Promise<Map<string, number>> {
	const rows = await db
		.select()
		.from(start)
		.where(eq(start.protocolId, protocolId));
	const places = new Map(
		passages.map((entry, index) => [passageId(entry), index]),
	);
	const starts = new Map<string, number>();
	for (const row of rows) {
		const item = findItem(items, row);
		const index = places.get(passageId(row));
		if (item !== undefined && index !== undefined) {
			starts.set(item.anchor, index);
		}
	}
	return starts;
}

/** Notes down where an item begins, or that it does not appear. */
export async function saveStart(
	db: PluginDb,
	{
		protocolId,
		item,
		items,
		at,
	}: {
		protocolId: string;
		item: AgendaItem;
		items: readonly AgendaItem[];
		at: StoredPassage | undefined;
	},
): Promise<void> {
	const rows = await db
		.select()
		.from(start)
		.where(eq(start.protocolId, protocolId));
	// Also a note with an earlier anchor or title of the item, or of one that had this anchor before.
	const outdated = rows.filter(
		(row) => row.anchor === item.anchor || findItem(items, row) === item,
	);
	await db.delete(start).where(
		and(
			eq(start.protocolId, protocolId),
			inArray(
				start.anchor,
				outdated.map(({ anchor }) => anchor),
			),
		),
	);
	if (at === undefined) return;
	const { recordingId, part, place } = at;
	await db.insert(start).values({
		...{ protocolId, anchor: item.anchor, title: item.publicTitle },
		...{ recordingId, part, place },
	});
}

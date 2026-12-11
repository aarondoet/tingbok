/*
 * The protocol list (P6-4): the protocols the reader may read, filtered and paged. The filters are the
 * query parameters of the list page's GET form. Protocols are ordered by their date, newest first; a
 * planned protocol has no start in its front matter yet, so its date is the one in its slug.
 */
import { and, count, desc, eq, gte, lte, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { protocol } from "../db/schema/index.ts";
import { filterCondition } from "../permissions/filter.ts";
import type { TypeFilter } from "../permissions/types.ts";
import { PROTOCOL_STATUSES } from "../db/schema/protocol.ts";
import { Temporal } from "#lib/time/temporal.ts";

export const PAGE_SIZE = 25;

export type ProtocolStatus = (typeof PROTOCOL_STATUSES)[number];

/** The filters of the list: each one is optional. `page` counts from 1. */
export type ListFilters = {
	typeId?: string;
	status?: ProtocolStatus;
	from?: Temporal.PlainDate;
	to?: Temporal.PlainDate;
	page: number;
};

/** A listed protocol: what the list shows, never its text. */
export type ListedProtocol = {
	id: string;
	slug: string;
	status: ProtocolStatus;
	typeName: string;
	typeShortName: string;
	hasInternal: boolean;
	/** `YYYY-MM-DD`, or `YYYY-MM-DD HH:mm` when the start is known. */
	date: string;
};

/** The date of a protocol as the database sorts it: its start, else the date in its slug. */
const DATE_SQL = sql<string>`COALESCE(${protocol.startsAtLocal}::date, substring(${protocol.slug} from '[0-9]{4}-[0-9]{2}-[0-9]{2}')::date)`; // raw-sql: the date of a protocol is its start, or the date in its slug while it is planned; Drizzle has no expression for it.

/** The date text of a row: the start when the indexer has written it, else the date in its slug. */
export function dateTextOf(row: {
	slug: string;
	startsAtLocal: Temporal.PlainDateTime | null;
	dateOnly: boolean;
}): string {
	if (row.startsAtLocal) {
		return row.dateOnly
			? row.startsAtLocal.toPlainDate().toString()
			: row.startsAtLocal
					.toString({ smallestUnit: "minute" })
					.replace("T", " ");
	}
	return /-(\d{4}-\d{2}-\d{2})(?:-\d+)?$/.exec(row.slug)![1]!;
}

/**
 * One page of the protocols the filter admits (`core:protocol.read`), with the total number of
 * matching rows so the page can link to the others.
 */
export async function listProtocols(
	database: Database,
	filter: TypeFilter,
	filters: ListFilters,
): Promise<{ rows: ListedProtocol[]; total: number; pages: number }> {
	const where = and(
		filterCondition(filter, {
			typeId: protocol.typeId,
			published: eq(protocol.status, "published"),
		}),
		filters.typeId ? eq(protocol.typeId, filters.typeId) : undefined,
		filters.status ? eq(protocol.status, filters.status) : undefined,
		filters.from ? gte(DATE_SQL, filters.from.toString()) : undefined,
		filters.to ? lte(DATE_SQL, filters.to.toString()) : undefined,
	);
	const [{ total }] = await database
		.select({ total: count() })
		.from(protocol)
		.where(where);
	const rows = await database.query.protocol.findMany({
		columns: {
			id: true,
			slug: true,
			status: true,
			startsAtLocal: true,
			dateOnly: true,
			hasInternal: true,
		},
		with: { type: { columns: { name: true, shortName: true } } },
		where: { RAW: () => where },
		orderBy: (table, { asc }) => [
			desc(DATE_SQL),
			desc(table.slug),
			asc(table.id),
		],
		limit: PAGE_SIZE,
		offset: (filters.page - 1) * PAGE_SIZE,
	});
	return {
		rows: rows.map((row) => ({
			id: row.id,
			slug: row.slug,
			status: row.status,
			typeName: row.type.name,
			typeShortName: row.type.shortName,
			hasInternal: row.hasInternal,
			date: dateTextOf(row),
		})),
		total,
		pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
	};
}

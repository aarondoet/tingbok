/*
 * The protocol list (P6-4): the protocols the reader may read, filtered and paged. The filters are the
 * query parameters of the list page's GET form. Protocols are ordered by their date, newest first; a
 * protocol whose text gives none (or that is not indexed yet) has the date in its slug.
 */
import { and, count, eq, gte, inArray, lte, sql } from "drizzle-orm";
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

/**
 * The date of a protocol as the database sorts it: its start, else the date in its slug. It takes the
 * table as an argument, because the relational query aliases it.
 */
function dateSqlOf(table: typeof protocol) {
	// raw-sql: the date of a protocol is its start, or the date in its slug while the text gives none; Drizzle has no expression for it.
	return sql<string>`COALESCE(${table.startsAtLocal}::date, substring(${table.slug} from '[0-9]{4}-[0-9]{2}-[0-9]{2}')::date)`;
}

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

/** A listed protocol from a row with its type. */
function listedOf(row: {
	id: string;
	slug: string;
	status: ProtocolStatus;
	startsAtLocal: Temporal.PlainDateTime | null;
	dateOnly: boolean;
	hasInternal: boolean;
	type: { name: string; shortName: string };
}): ListedProtocol {
	return {
		id: row.id,
		slug: row.slug,
		status: row.status,
		typeName: row.type.name,
		typeShortName: row.type.shortName,
		hasInternal: row.hasInternal,
		date: dateTextOf(row),
	};
}

/** The conditions of a list: the filter of the reader and the query's filters, for the given table. */
function conditionsOf(
	table: typeof protocol,
	filter: TypeFilter,
	filters: Omit<ListFilters, "page">,
) {
	// The filter always gives a condition, so the `and` of the conditions is defined.
	return and(
		filterCondition(filter, {
			typeId: table.typeId,
			published: eq(table.status, "published"),
		}),
		filters.typeId ? eq(table.typeId, filters.typeId) : undefined,
		filters.status ? eq(table.status, filters.status) : undefined,
		filters.from ? gte(dateSqlOf(table), filters.from.toString()) : undefined,
		filters.to ? lte(dateSqlOf(table), filters.to.toString()) : undefined,
	)!;
}

/** The statuses of a protocol that is still to be held, and of one that was held. */
const UPCOMING_STATUSES: ProtocolStatus[] = ["planned", "in-progress"];
const RECENT_STATUSES: ProtocolStatus[] = ["draft", "publishing", "published"];

/** How many protocols each dashboard list shows. */
export const DASHBOARD_SIZE = 5;

/**
 * The dashboard's two short lists of the protocols the filter admits: the upcoming ones (planned or
 * in progress, dated `today` or later, the nearest date first) and the recent ones (drafted or published, the newest first).
 */
export async function dashboardProtocols(
	database: Database,
	filter: TypeFilter,
	today: Temporal.PlainDate,
): Promise<{ upcoming: ListedProtocol[]; recent: ListedProtocol[] }> {
	const fetch = async (statuses: ProtocolStatus[], newestFirst: boolean) => {
		const from = newestFirst ? undefined : today;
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
			where: {
				RAW: (table) =>
					and(
						conditionsOf(table, filter, { from }),
						inArray(table.status, statuses),
					)!,
			},
			orderBy: (table, { asc, desc }) =>
				newestFirst
					? [desc(dateSqlOf(table)), desc(table.slug), asc(table.id)]
					: [asc(dateSqlOf(table)), asc(table.slug), asc(table.id)],
			limit: DASHBOARD_SIZE,
		});
		return rows.map(listedOf);
	};
	return {
		upcoming: await fetch(UPCOMING_STATUSES, false),
		recent: await fetch(RECENT_STATUSES, true),
	};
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
	const [{ total }] = await database
		.select({ total: count() })
		.from(protocol)
		.where(conditionsOf(protocol, filter, filters));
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
		where: { RAW: (table) => conditionsOf(table, filter, filters) },
		orderBy: (table, { asc, desc }) => [
			desc(dateSqlOf(table)),
			desc(table.slug),
			asc(table.id),
		],
		limit: PAGE_SIZE,
		offset: (filters.page - 1) * PAGE_SIZE,
	});
	return {
		rows: rows.map(listedOf),
		total,
		pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
	};
}

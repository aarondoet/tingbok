/*
 * Applying a `TypeFilter` (from `policy.filter`): to one resource, and as a Drizzle condition for
 * list queries, so that lists show exactly the rows `can` allows.
 */
import { and, inArray, type SQL, sql, type SQLWrapper } from "drizzle-orm";
import type { Resource, TypeFilter } from "./types.ts";

/** Whether a filter admits a resource. */
export function filterAllows(filter: TypeFilter, resource: Resource): boolean {
	const typeId = resource.kind === "type" ? resource.id : resource.typeId;
	switch (filter.kind) {
		case "all":
			return true;
		case "types":
			return filter.typeIds.includes(typeId);
		case "published":
			return (
				resource.kind === "protocol" &&
				resource.published &&
				filter.typeIds.includes(typeId)
			);
		case "none":
			return false;
	}
}

/**
 * A `WHERE` condition for a filter. `typeId` is the column holding the row's meeting type;
 * `published` is a condition that is true for published protocols, required for a `published`
 * filter (a query that cannot tell which rows are published gets no rows).
 */
export function filterCondition(
	filter: TypeFilter,
	columns: { typeId: SQLWrapper; published?: SQLWrapper },
): SQL {
	switch (filter.kind) {
		case "all":
			// raw-sql: the constant condition; Drizzle has no helper for it.
			return sql`true`;
		case "types":
			return filter.typeIds.length > 0
				? inArray(columns.typeId, filter.typeIds)
				: sql`false`; // raw-sql: the constant condition (no ids).
		case "published":
			return filter.typeIds.length > 0 && columns.published
				? and(inArray(columns.typeId, filter.typeIds), columns.published)!
				: sql`false`; // raw-sql: the constant condition (nothing readable).
		case "none":
			// raw-sql: the constant condition; Drizzle has no helper for it.
			return sql`false`;
	}
}

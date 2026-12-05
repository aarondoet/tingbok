/*
 * The audit viewer's queries (SPEC §10.6): the filter of the viewer and of its CSV export, the
 * page of entries, and the entry shown in the drawer. Dates are calendar days in the instance's
 * time zone (`getTimezone()`), both included.
 */
import { error } from "@sveltejs/kit";
import * as v from "valibot";
import {
	type AuditQuery,
	AuditQuery as AuditQuerySchema,
} from "#lib/remote/audit.schema.ts";
import { m } from "#lib/i18n/generated/messages.js";
import type { Temporal } from "#lib/time/temporal.ts";
import type { Database } from "../db/client.ts";
import { AUDIT_ACTOR_KINDS } from "#lib/audit/actor-kinds.ts";

export type AuditActorKind = (typeof AUDIT_ACTOR_KINDS)[number];

/** The entries of one page of the viewer. */
export const PAGE_SIZE = 50;

/** The filter of the viewer and the export, with blank fields left out. */
export type AuditFilter = {
	actor?: AuditActorKind;
	action?: string;
	target?: string;
	/** The first and the last calendar day (both included). */
	from?: Temporal.PlainDate;
	to?: Temporal.PlainDate;
};

/** Reads the query from the URL's search parameters; an invalid value answers 400. */
export function parseAuditQuery(params: URLSearchParams): AuditQuery {
	const parsed = v.safeParse(AuditQuerySchema, Object.fromEntries(params));
	if (!parsed.success) error(400, m.audit_error_invalid());
	return parsed.output;
}

/** The filter part of a query. */
export function auditFilterOf(query: AuditQuery): AuditFilter {
	return {
		...(query.actor ? { actor: query.actor } : {}),
		...(query.action ? { action: query.action } : {}),
		...(query.target ? { target: query.target } : {}),
		...(query.from ? { from: query.from } : {}),
		...(query.to ? { to: query.to } : {}),
	};
}

/**
 * The rows matching `filter`, newest first, below the chain position `before` when it is given.
 * The date range is turned into instants in `zone`, the end day excluded at the far side.
 */
export function auditWhere(filter: AuditFilter, zone: string, before?: number) {
	const at: { gte?: Temporal.Instant; lt?: Temporal.Instant } = {};
	if (filter.from) {
		at.gte = filter.from.toZonedDateTime({ timeZone: zone }).toInstant();
	}
	if (filter.to) {
		at.lt = filter.to
			.add({ days: 1 })
			.toZonedDateTime({ timeZone: zone })
			.toInstant();
	}
	return {
		...(filter.actor ? { actorKind: filter.actor } : {}),
		...(filter.action ? { action: filter.action } : {}),
		...(filter.target ? { targetId: filter.target } : {}),
		...(filter.from || filter.to ? { at } : {}),
		...(before !== undefined ? { seq: { lt: before } } : {}),
	};
}

/**
 * One page of the viewer: up to `PAGE_SIZE` entries, newest first, and the chain position to pass
 * as `before` for the next page (undefined on the last one). The entry in the drawer is loaded
 * separately, so it is shown even when it lies on another page.
 */
export async function auditPage(
	database: Database,
	query: AuditQuery,
	zone: string,
) {
	const filter = auditFilterOf(query);
	const before = query.before ? Number(query.before) : undefined;
	const rows = await database.query.auditLog.findMany({
		where: auditWhere(filter, zone, before),
		orderBy: { seq: "desc" },
		limit: PAGE_SIZE + 1,
	});
	const entries = rows.slice(0, PAGE_SIZE);
	const older = rows.length > PAGE_SIZE ? entries.at(-1)!.seq : undefined;
	const selected = query.entry
		? await database.query.auditLog.findFirst({
				where: { id: query.entry },
			})
		: undefined;
	return { entries, older, selected };
}

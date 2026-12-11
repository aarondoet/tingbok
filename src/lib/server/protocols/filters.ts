/*
 * The query parameters of the protocol list and of the create page, read into typed values. A value
 * that does not read is ignored (the list shows every row the filter admits), so a stale link never fails.
 */
import { Temporal } from "#lib/time/temporal.ts";
import { PROTOCOL_STATUSES } from "../db/schema/protocol.ts";
import type { ListFilters, ProtocolStatus } from "./list.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A `YYYY-MM-DD` parameter as a calendar date, or undefined when it is empty or not a date. */
function dateParam(text: string | null): Temporal.PlainDate | undefined {
	if (!text || !DATE.test(text)) return undefined;
	try {
		return Temporal.PlainDate.from(text);
	} catch {
		return undefined;
	}
}

/** The list's filters and page from the URL's query parameters. */
export function listFiltersOf(params: URLSearchParams): ListFilters {
	const typeParam = params.get("type") ?? "";
	const statusParam = params.get("status") ?? "";
	const page = Number.parseInt(params.get("page") ?? "1", 10);
	const status = PROTOCOL_STATUSES.find((value) => value === statusParam) as
		ProtocolStatus | undefined;
	return {
		typeId: UUID.test(typeParam) ? typeParam : undefined,
		status,
		from: dateParam(params.get("from")),
		to: dateParam(params.get("to")),
		page: Number.isInteger(page) && page >= 1 ? page : 1,
	};
}

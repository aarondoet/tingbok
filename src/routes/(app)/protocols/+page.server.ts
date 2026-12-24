import { redirect } from "@sveltejs/kit";
import { loginPath } from "#lib/server/auth/redirect.ts";
import { db } from "#lib/server/db/index.ts";
import { PROTOCOL_STATUSES } from "#lib/server/db/schema/protocol.ts";
import { listFiltersOf } from "#lib/server/protocols/filters.ts";
import { listProtocols } from "#lib/server/protocols/list.ts";
import { filterCondition } from "#lib/server/permissions/filter.ts";
import { actorOf, requestPolicy } from "#lib/server/permissions/request.ts";
import type { PageServerLoad } from "./$types";

/**
 * The protocols the signed-in user may read (`core:protocol.read`), filtered by the query parameters of
 * the page's GET form and paged with real links. Works without JavaScript.
 */
export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.user) redirect(303, loginPath(`${url.pathname}${url.search}`));
	const actor = actorOf(locals);
	const policy = await requestPolicy(locals);
	const filters = listFiltersOf(url.searchParams);
	const list = await listProtocols(
		db(),
		policy.filter(actor, "core:protocol.read"),
		filters,
	);
	const types = await db().query.meetingType.findMany({
		columns: { id: true, name: true, shortName: true },
		where: {
			RAW: (table) =>
				filterCondition(policy.filter(actor, "core:meeting-type.read"), {
					typeId: table.id,
				}),
		},
		orderBy: (table, { asc }) => asc(table.name),
	});
	// The query of the filters without the page, so the page links keep the filters (serialisable).
	const params = new URLSearchParams(url.searchParams);
	params.delete("page");
	params.delete("deleted");
	return {
		...list,
		page: filters.page,
		/** Whether the page opened after a protocol was deleted. */
		deleted: url.searchParams.get("deleted") === "1",
		query: params.toString(),
		types: types.map((type) => ({
			...type,
			selected: type.id === filters.typeId,
		})),
		statuses: PROTOCOL_STATUSES.map((status) => ({
			value: status,
			selected: status === filters.status,
		})),
		filters: {
			type: filters.typeId ?? "",
			status: filters.status ?? "",
			from: filters.from?.toString() ?? "",
			to: filters.to?.toString() ?? "",
		},
		canCreate: types.some((type) =>
			policy.can(actor, "core:protocol.create", { kind: "type", id: type.id }),
		),
	};
};

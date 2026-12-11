import { redirect } from "@sveltejs/kit";
import { loginPath } from "#lib/server/auth/redirect.ts";
import { db } from "#lib/server/db/index.ts";
import { filterCondition } from "#lib/server/permissions/filter.ts";
import { actorOf, requestPolicy } from "#lib/server/permissions/request.ts";
import type { PageServerLoad } from "./$types";

/**
 * The meeting types the signed-in user may read (`core:meeting-type.read`), with the ones they may
 * manage (`core:meeting-type.manage`) linked to their settings. Creating a type needs the admin
 * permission, which the page shows as a link.
 */
export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.user) redirect(303, loginPath(`${url.pathname}${url.search}`));
	const actor = actorOf(locals);
	const policy = await requestPolicy(locals);
	const filter = policy.filter(actor, "core:meeting-type.read");
	// `filterCondition` admits no row for a filter that admits none, so no separate branch is needed.
	const rows = await db().query.meetingType.findMany({
		columns: {
			id: true,
			name: true,
			shortName: true,
			anonymousRead: true,
		},
		where: {
			RAW: (table) => filterCondition(filter, { typeId: table.id }),
		},
		orderBy: (table, { asc }) => asc(table.name),
	});
	return {
		types: rows.map((row) => ({
			...row,
			canManage: policy.can(actor, "core:meeting-type.manage", {
				kind: "type",
				id: row.id,
			}),
		})),
		canCreate: policy.can(actor, "core:meeting-type.admin"),
		deleted: url.searchParams.has("deleted"),
	};
};

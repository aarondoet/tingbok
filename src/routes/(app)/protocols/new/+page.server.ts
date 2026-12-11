import { redirect } from "@sveltejs/kit";
import { loginPath } from "#lib/server/auth/redirect.ts";
import { db } from "#lib/server/db/index.ts";
import { filterCondition } from "#lib/server/permissions/filter.ts";
import { actorOf, requestPolicy } from "#lib/server/permissions/request.ts";
import type { PageServerLoad } from "./$types";

/**
 * The form of a new protocol: the meeting types the user may create protocols of
 * (`core:protocol.create` on the type). Creating needs JavaScript; the page says so.
 */
export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.user) redirect(303, loginPath(`${url.pathname}${url.search}`));
	const actor = actorOf(locals);
	const policy = await requestPolicy(locals);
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
	return {
		types: types.filter((type) =>
			policy.can(actor, "core:protocol.create", { kind: "type", id: type.id }),
		),
	};
};

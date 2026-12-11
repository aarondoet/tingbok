import { db } from "#lib/server/db/index.ts";
import { actorOf, requestPolicy } from "#lib/server/permissions/request.ts";
import { dashboardProtocols } from "#lib/server/protocols/list.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { getTimezone } from "#lib/time/timezone.ts";
import type { PageServerLoad } from "./$types";

/**
 * The dashboard's lists: the upcoming and the recent protocols the signed-in user may read
 * (`core:protocol.read`). A visitor who is not signed in sees none.
 */
export const load: PageServerLoad = async ({ locals }) => {
	if (!locals.user) return { upcoming: [], recent: [] };
	const policy = await requestPolicy(locals);
	return dashboardProtocols(
		db(),
		policy.filter(actorOf(locals), "core:protocol.read"),
		Temporal.Now.plainDateISO(await getTimezone()),
	);
};

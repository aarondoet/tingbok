import { db } from "#lib/server/db/index.ts";
import { actorOf, requestPolicy } from "#lib/server/permissions/request.ts";
import { dashboardProtocols } from "#lib/server/protocols/list.ts";
import { appPageSeo } from "#lib/server/seo/index.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { getTimezone } from "#lib/time/timezone.ts";
import type { PageServerLoad } from "./$types";

/**
 * The dashboard's lists: the upcoming and the recent protocols the signed-in user may read
 * (`core:protocol.read`). A visitor who is not signed in sees none. Plugins may extend the head (`seo.head`).
 */
export const load: PageServerLoad = async ({ locals, url }) => {
	const seo = await appPageSeo("start", {
		locale: locals.i18n.locale,
		path: url.pathname,
	});
	if (!locals.user) return { upcoming: [], recent: [], seo };
	const policy = await requestPolicy(locals);
	const lists = await dashboardProtocols(
		db(),
		policy.filter(actorOf(locals), "core:protocol.read"),
		Temporal.Now.plainDateISO(await getTimezone()),
	);
	return { ...lists, seo };
};

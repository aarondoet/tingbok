import { error } from "@sveltejs/kit";
import { db } from "#lib/server/db/index.ts";
import { readProtocolLayout } from "#lib/server/protocol-layout.ts";
import type { PageServerLoad } from "./$types";

/**
 * Test-only. The locale and the zone the editor's lint and shorthand use, and the signed-in user's pane
 * layout, from the request. A build without test routes answers 404 (the `(test)` layout).
 */
export const load: PageServerLoad = async ({ locals }) => {
	if (!__TEST_ROUTES__) error(404);
	return {
		locale: locals.i18n.locale,
		timeZone: locals.timeZone,
		layout: await readProtocolLayout(db(), locals.user?.id),
	};
};

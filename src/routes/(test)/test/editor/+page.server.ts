import { error } from "@sveltejs/kit";
import type { PageServerLoad } from "./$types";

/**
 * Test-only. The locale and the zone the editor's lint and shorthand use, from the request. A build
 * without test routes answers 404 (the `(test)` layout).
 */
export const load: PageServerLoad = ({ locals }) => {
	if (!__TEST_ROUTES__) error(404);
	return {
		locale: locals.i18n.locale,
		timeZone: locals.timeZone,
	};
};

import { redirect } from "@sveltejs/kit";
import { loginPath } from "#lib/server/auth/redirect.ts";
import type { PageServerLoad } from "./$types";

/** Only for signed-in users: anyone else signs in first and comes back here. */
export const load: PageServerLoad = ({ locals, url }) => {
	if (!locals.user) redirect(303, loginPath(`${url.pathname}${url.search}`));
	return { currentLocale: locals.user.locale };
};

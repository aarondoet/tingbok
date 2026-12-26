import { redirect } from "@sveltejs/kit";
import {
	LOGIN_REFUSED_COOKIE,
	loginProblem,
	returnPath,
} from "#lib/server/auth/redirect.ts";
import { appPageSeo } from "#lib/server/seo/index.ts";
import type { PageServerLoad } from "./$types";

/**
 * The sign-in page: where to return afterwards (`redirect`) and why the last attempt failed
 * (`error`). Someone already signed in goes straight on. Plugins may extend the head (`seo.head`).
 */
export const load: PageServerLoad = async ({ cookies, locals, url }) => {
	const to = returnPath(url.searchParams.get("redirect"));
	if (locals.user) redirect(303, to);
	const problem = loginProblem(url.searchParams.get("error"));
	const reason =
		problem === "refused" ? cookies.get(LOGIN_REFUSED_COOKIE) : undefined;
	return {
		redirect: to,
		// Without its reason (the cookie is short-lived), a refusal is a sign-in that did not work.
		problem: problem === "refused" && !reason ? "failed" : problem,
		reason,
		seo: await appPageSeo("sign-in", {
			locale: locals.i18n.locale,
			path: url.pathname,
		}),
	};
};

import { redirect } from "@sveltejs/kit";
import { loginProblem, returnPath } from "#lib/server/auth/redirect.ts";
import { appPageSeo } from "#lib/server/seo/index.ts";
import type { PageServerLoad } from "./$types";

/**
 * The sign-in page: where to return afterwards (`redirect`) and why the last attempt failed
 * (`error`). Someone already signed in goes straight on. Plugins may extend the head (`seo.head`).
 */
export const load: PageServerLoad = async ({ locals, url }) => {
	const to = returnPath(url.searchParams.get("redirect"));
	if (locals.user) redirect(303, to);
	return {
		redirect: to,
		problem: loginProblem(url.searchParams.get("error")),
		seo: await appPageSeo("sign-in", {
			locale: locals.i18n.locale,
			path: url.pathname,
		}),
	};
};

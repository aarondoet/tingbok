import { redirect } from "@sveltejs/kit";
import { loginProblem, returnPath } from "#lib/server/auth/redirect.ts";
import type { PageServerLoad } from "./$types";

/**
 * The sign-in page: where to return afterwards (`redirect`) and why the last attempt failed
 * (`error`). Someone already signed in goes straight on.
 */
export const load: PageServerLoad = ({ locals, url }) => {
	const to = returnPath(url.searchParams.get("redirect"));
	if (locals.user) redirect(303, to);
	return {
		redirect: to,
		problem: loginProblem(url.searchParams.get("error")),
	};
};

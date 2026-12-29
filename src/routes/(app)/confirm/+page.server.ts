import { redirect } from "@sveltejs/kit";
import { CONFIRMED_FOR } from "#lib/server/auth/confirm.ts";
import {
	confirmPath,
	confirmProblem,
	loginPath,
	returnPath,
} from "#lib/server/auth/redirect.ts";
import type { PageServerLoad } from "./$types";

/**
 * The page where somebody who is signed in confirms that it is them: where to return afterwards (`redirect`) and why
 * the last attempt failed (`error`).
 */
export const load: PageServerLoad = ({ locals, url }) => {
	const to = returnPath(url.searchParams.get("redirect"));
	if (!locals.user) redirect(303, loginPath(confirmPath(to)));
	return {
		redirect: to,
		problem: confirmProblem(url.searchParams.get("error")),
		minutes: CONFIRMED_FOR.minutes,
	};
};

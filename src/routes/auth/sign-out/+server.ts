import { authHeaders } from "#lib/server/auth/handle.ts";
import { auth } from "#lib/server/auth/index.ts";
import type { RequestHandler } from "./$types";

/**
 * Signs out: the header's sign-out button posts here (no JavaScript needed). Ends the app's
 * session (not the one at the identity provider) and shows the start page.
 */
export const POST: RequestHandler = async (event) => {
	const response = await auth().api.signOut({
		headers: authHeaders(event),
		asResponse: true,
	});
	const headers = new Headers({ location: "/" });
	for (const cookie of response.headers.getSetCookie()) {
		headers.append("set-cookie", cookie);
	}
	return new Response(null, { status: 303, headers });
};

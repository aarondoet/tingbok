import { auditRequestOf } from "#lib/server/audit/log.ts";
import { authHeaders } from "#lib/server/auth/handle.ts";
import { auth } from "#lib/server/auth/index.ts";
import { endSession } from "#lib/server/auth/sessions.ts";
import { transaction } from "#lib/server/db/index.ts";
import type { RequestHandler } from "./$types";

/**
 * Signs out: the header's sign-out button posts here (no JavaScript needed). Ends the app's
 * session (not the one at the identity provider), records it in the audit log in the same
 * transaction, and shows the start page. better-auth then clears the cookie.
 */
export const POST: RequestHandler = async (event) => {
	const { user, session } = event.locals;
	if (user && session) {
		await transaction((tx) =>
			endSession(tx, user.id, session.id, auditRequestOf(event)),
		);
	}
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

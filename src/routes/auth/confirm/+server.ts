import { AUTH_BASE_PATH } from "#lib/server/auth/auth.ts";
import { ATTEMPT_SECONDS, CONFIRM_COOKIE } from "#lib/server/auth/confirm.ts";
import { auth } from "#lib/server/auth/index.ts";
import {
	confirmPath,
	loginPath,
	returnPath,
} from "#lib/server/auth/redirect.ts";
import { logger } from "#lib/server/log.ts";
import { rateLimit } from "#lib/server/ratelimit/index.ts";
import { redirect } from "@sveltejs/kit";
import type { RequestHandler } from "./$types";

/** How often somebody can start this in the time window. */
const LIMIT = { limit: 10, windowSeconds: 600 };

/**
 * Starts signing in again to confirm a step: the form of the page `/confirm` posts here (no JavaScript needed). The
 * provider sends the browser back to the callback of signing in, where `handleAuth` finishes it.
 */
export const POST: RequestHandler = async ({
	cookies,
	locals,
	request,
	url,
}) => {
	const form = await request.formData();
	const to = returnPath(form.get("redirect"));
	const { session, user } = locals;
	if (!user || !session) redirect(303, loginPath(confirmPath(to)));
	const { allowed } = await rateLimit({
		key: `auth-confirm:${user.id}`,
		...LIMIT,
	});
	if (!allowed) redirect(303, confirmPath(to, "rate-limited"));
	let started;
	try {
		started = await auth().confirmation.start(
			{ userId: user.id, email: user.email, sessionId: session.id },
			to,
		);
	} catch (error) {
		logger.warn({ err: error }, "A user could not start to confirm a step");
		redirect(303, confirmPath(to, "failed"));
	}
	cookies.set(CONFIRM_COOKIE, started.cookie, {
		path: AUTH_BASE_PATH,
		httpOnly: true,
		// The provider sends the browser back with an ordinary navigation, which carries the cookie.
		sameSite: "lax",
		secure: url.protocol === "https:",
		maxAge: ATTEMPT_SECONDS,
	});
	// The identity provider of this instance, from its configuration.
	redirect(303, started.url, { external: true });
};

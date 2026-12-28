import { redirect, type RequestEvent } from "@sveltejs/kit";
import type { Handle } from "@sveltejs/kit/hooks";
import { AUTH_BASE_PATH, isHttpEndpoint } from "./auth.ts";
import { auditConfirmation, auditLoginFailed } from "../audit/core.ts";
import { auditRequestOf } from "../audit/log.ts";
import { db } from "../db/index.ts";
import { type Logger, logger } from "../log.ts";
import { CONFIRM_COOKIE } from "./confirm.ts";
import { auth } from "./index.ts";
import { confirmPath, loginPath } from "./redirect.ts";

/**
 * A copy of `request` whose `X-Forwarded-For` is exactly the client's address as adapter-node
 * determined it (the connection, or the header configured with `ADDRESS_HEADER` behind a proxy).
 * better-auth reads the address from that header for its rate limits, so a client can never
 * choose its own.
 */
export function withClientAddress(request: Request, address: string): Request {
	const headers = new Headers(request.headers);
	headers.set("x-forwarded-for", address);
	return new Request(request, { headers });
}

/** Headers that carry the client's address to better-auth, for the routes that call it. */
export function authHeaders(
	event: Pick<RequestEvent, "request" | "getClientAddress">,
): Headers {
	const headers = new Headers(event.request.headers);
	headers.set("x-forwarded-for", event.getClientAddress());
	return headers;
}

/**
 * Serves the better-auth endpoints listed in `HTTP_ENDPOINTS` under `/api/auth/` (the provider's callback also ends
 * the attempt of somebody who signed in again to confirm a step) and puts the
 * signed-in user (with their current groups) and session into `event.locals` for everything else,
 * including the other paths under `/api/auth/`, which the app answers with its 404 page. Runs before
 * the locale strategy, which reads the user's language. A session whose expiry better-auth extended
 * gets its renewed cookie on the response.
 *
 * The groups are refreshed at the provider first when they are older than the refresh interval. If
 * that ends the user's sessions, a page request is sent to the sign-in page, which says why the session
 * has ended, and the cookie is cleared. Any other request goes on signed out and leaves the cookie: the
 * user does not see its answer, so the next page load finds a cookie without a session and sends the
 * user to the sign-in page then (ADR 0023).
 */
export const handleAuth: Handle = async ({ event, resolve }) => {
	const { pathname } = event.url;
	if (
		pathname.startsWith(`${AUTH_BASE_PATH}/`) &&
		isHttpEndpoint(pathname.slice(AUTH_BASE_PATH.length))
	) {
		if (
			auth().confirmation.isAnswerTo(
				event.url.searchParams,
				event.cookies.get(CONFIRM_COOKIE),
			)
		) {
			await finishConfirmation(event);
		}
		const response = await auth().handler(
			withClientAddress(event.request, event.getClientAddress()),
		);
		// Every served endpoint is the provider's callback (HTTP_ENDPOINTS).
		await recordFailedSignIn(event, response);
		return response;
	}
	const { headers, response: found } = await auth().api.getSession({
		headers: event.request.headers,
		returnHeaders: true,
	});
	if (found) {
		const { user, session } = found;
		const current = await auth().groups.current(user.id);
		if (current.kind === "ended") {
			if (isPageRequest(event)) {
				await clearSessionCookie(event);
				redirect(
					303,
					loginPath(
						`${pathname}${event.url.search}`,
						current.reason === "expired" ? "session-expired" : "session-ended",
					),
				);
			}
			return resolve(event);
		}
		event.locals.user = {
			id: user.id,
			name: user.name,
			email: user.email,
			locale: user.locale,
			groups: current.groups,
		};
		event.locals.session = { id: session.id };
	} else if (await hasSessionCookie(event)) {
		if (isPageRequest(event)) {
			await clearSessionCookie(event);
			if (pathname !== "/login") {
				redirect(
					303,
					loginPath(`${pathname}${event.url.search}`, "signed-out"),
				);
			}
		}
		// Without better-auth's own headers, which would clear the cookie on every request.
		return resolve(event);
	}
	const response = await resolve(event);
	for (const cookie of headers.getSetCookie()) {
		response.headers.append("set-cookie", cookie);
	}
	return response;
};

/** Ends the attempt of somebody who signed in again at the provider, and sends them to where they came from. */
async function finishConfirmation(
	event: Pick<RequestEvent, "cookies" | "getClientAddress" | "request" | "url">,
): Promise<never> {
	const found = await auth().api.getSession({
		headers: event.request.headers,
		// The next request extends the session, where the answer can carry the renewed cookie.
		query: { disableRefresh: true },
	});
	const who = found
		? { userId: found.user.id, sessionId: found.session.id }
		: undefined;
	const { to, problem, detail } = await auth().confirmation.finish(
		event.url.searchParams,
		event.cookies.get(CONFIRM_COOKIE),
		who,
	);
	event.cookies.delete(CONFIRM_COOKIE, { path: AUTH_BASE_PATH });
	if (problem !== undefined) {
		logger.warn({ problem, detail }, "A user could not confirm a step");
	}
	if (who !== undefined) {
		await auditConfirmation(db(), {
			...who,
			reason: problem,
			request: auditRequestOf(event),
		});
	}
	redirect(303, problem === undefined ? to : confirmPath(to, problem));
}

async function hasSessionCookie(
	event: Pick<RequestEvent, "cookies">,
): Promise<boolean> {
	const { name } = (await auth().$context).authCookies.sessionToken;
	return event.cookies.get(name) !== undefined;
}

async function clearSessionCookie(
	event: Pick<RequestEvent, "cookies">,
): Promise<void> {
	const { name, attributes } = (await auth().$context).authCookies.sessionToken;
	event.cookies.delete(name, {
		path: "/",
		httpOnly: true,
		sameSite: "lax",
		secure: attributes.secure ?? false,
	});
}

/**
 * A request for a page (or its data), which can be sent elsewhere: not a remote function call, and not
 * something a page loads on its own, such as an image. Browsers name the destination over HTTPS and on
 * localhost; without the header, every other GET counts as a page.
 */
function isPageRequest(
	event: Pick<RequestEvent, "request" | "isRemoteRequest" | "isDataRequest">,
): boolean {
	const { method, headers } = event.request;
	if ((method !== "GET" && method !== "HEAD") || event.isRemoteRequest) {
		return false;
	}
	const destination = headers.get("sec-fetch-dest");
	return (
		event.isDataRequest || destination === null || destination === "document"
	);
}

/** The longest failure reason recorded (it may come from the provider's redirect). */
const MAX_REASON = 100;

/**
 * Why the provider's callback ended without a session, or undefined when it did not fail. A
 * failure is a redirect with an `error` parameter (better-auth's code, or the provider's, such as
 * `access_denied`) or an error status; `rate-limited` when better-auth's limiter refused it. The
 * redirect of a form-post callback to its GET form is not an outcome.
 */
export function failedSignInReason(response: Response): string | undefined {
	if (response.status === 429) return "rate-limited";
	if (response.status >= 400) return `status-${response.status}`;
	const location = response.headers.get("location");
	if (location === null) return undefined;
	const error = new URL(location, "http://localhost").searchParams.get("error");
	return error === null ? undefined : error.slice(0, MAX_REASON) || "unknown";
}

/**
 * Records a failed sign-in (`core:auth.login-failed`). There is no change to record it with, so it
 * is written on its own; if that fails, the failure is logged and the visitor still gets the answer.
 */
export async function recordFailedSignIn(
	event: Pick<RequestEvent, "request" | "getClientAddress">,
	response: Response,
	log: Pick<Logger, "error"> = logger,
): Promise<void> {
	const reason = failedSignInReason(response);
	if (reason === undefined) return;
	try {
		await auditLoginFailed(db(), { reason, request: auditRequestOf(event) });
	} catch (error) {
		log.error({ err: error, reason }, "A failed sign-in could not be audited");
	}
}

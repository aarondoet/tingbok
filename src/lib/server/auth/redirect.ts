const BASE = "http://tingbok.invalid";

/**
 * A path on this site to return to after signing in, from untrusted input (a form field or a query
 * parameter): its path, query and fragment if it is a same-site path, otherwise the start page.
 * Absolute URLs, protocol-relative `//host` and `/\host` (which browsers read as `//host`) are
 * refused, so a link cannot send a user elsewhere after signing in.
 */
export function returnPath(value: unknown): string {
	if (
		typeof value !== "string" ||
		!value.startsWith("/") ||
		/^\/[/\\]/.test(value)
	) {
		return "/";
	}
	// Browsers drop tabs and newlines in URLs, so "/\t/host" is "//host": compare the origin.
	const url = new URL(value, BASE);
	if (url.origin !== BASE) return "/";
	return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * What the sign-in page explains: signing in did not complete (`failed`, `rate-limited`, or `refused` by a
 * plugin, whose reason is in `LOGIN_REFUSED_COOKIE`), or the
 * session ended because the provider no longer confirms the user (`session-ended`) or could not be
 * reached for too long (`session-expired`), or it ended earlier for a reason that is no longer known
 * (`signed-out`).
 */
export type LoginProblem =
	| "failed"
	| "rate-limited"
	| "refused"
	| "session-ended"
	| "session-expired"
	| "signed-out";

const PROBLEMS: ReadonlySet<string> = new Set([
	"rate-limited",
	"refused",
	"session-ended",
	"session-expired",
	"signed-out",
]);

/** Holds the reason a plugin gave for refusing a sign-in, until the sign-in page has shown it. */
export const LOGIN_REFUSED_COOKIE = "tingbok.login-refused";

/** The longest reason the cookie takes: a browser refuses cookies above 4 KB, and the text is encoded. */
export const MAX_REFUSAL = 300;

/** The cookie's attributes: only the sign-in page reads it, and only right after the refusal. */
export function loginRefusedOptions(secure: boolean) {
	return {
		path: "/login",
		httpOnly: true,
		sameSite: "lax",
		secure,
		maxAge: 60,
	} as const;
}

/** The sign-in page, returning to `to` afterwards, with a problem to show. */
export function loginPath(to: string, problem?: LoginProblem): string {
	const query = new URLSearchParams();
	if (to !== "/") query.set("redirect", to);
	if (problem) query.set("error", problem);
	const search = query.toString();
	return search ? `/login?${search}` : "/login";
}

/** The problem named by the sign-in page's `error` parameter (better-auth sets its own codes). */
export function loginProblem(value: string | null): LoginProblem | undefined {
	if (!value) return undefined;
	return PROBLEMS.has(value) ? (value as LoginProblem) : "failed";
}

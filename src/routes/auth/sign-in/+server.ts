import { AUTH_BASE_PATH, PROVIDER_ID } from "#lib/server/auth/auth.ts";
import { authHeaders } from "#lib/server/auth/handle.ts";
import { auth } from "#lib/server/auth/index.ts";
import { loginPath, returnPath } from "#lib/server/auth/redirect.ts";
import type { RequestHandler } from "./$types";

/**
 * Starts signing in: the sign-in page's form posts here (no JavaScript needed). better-auth's own
 * endpoint takes only JSON, so this route calls it through better-auth's HTTP handler (which
 * applies the rate limit) and answers with a redirect to the identity provider, passing on the
 * cookie that holds the sign-in state. After signing in, the user returns to `redirect`.
 */
export const POST: RequestHandler = async (event) => {
	const form = await event.request.formData();
	const to = returnPath(form.get("redirect"));
	const headers = authHeaders(event);
	headers.set("content-type", "application/json");
	headers.set("origin", event.url.origin);
	headers.delete("content-length");
	const response = await auth().handler(
		new Request(new URL(`${AUTH_BASE_PATH}/sign-in/social`, event.url), {
			method: "POST",
			headers,
			body: JSON.stringify({
				provider: PROVIDER_ID,
				callbackURL: to,
				errorCallbackURL: loginPath(to),
			}),
		}),
	);
	if (response.status === 429) {
		return seeOther(loginPath(to, "rate-limited"));
	}
	const { url } = response.ok
		? ((await response.json()) as { url?: string })
		: {};
	if (!url) return seeOther(loginPath(to, "failed"));
	return seeOther(url, response.headers.getSetCookie());
};

function seeOther(location: string, cookies: string[] = []): Response {
	const headers = new Headers({ location });
	for (const cookie of cookies) headers.append("set-cookie", cookie);
	return new Response(null, { status: 303, headers });
}

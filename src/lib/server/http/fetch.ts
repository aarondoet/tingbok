/**
 * The one place where the server makes HTTP requests of its own: every request gets a timeout,
 * never follows a redirect (a 3xx answer is returned as it is), and identifies itself. The guard
 * against private network addresses joins this module with the first user-configured targets
 * (webhooks); admin-configured endpoints such as the identity provider stay exempt from it.
 */

/** How long a request may take by default, in milliseconds. */
export const DEFAULT_TIMEOUT_MS = 10_000;

export type ServerFetchInit = Omit<RequestInit, "redirect" | "signal"> & {
	/** How long the request may take, in milliseconds (default `DEFAULT_TIMEOUT_MS`). */
	timeoutMs?: number;
};

/** The server's `fetch`: like the global one, with a timeout and without redirects. */
export function serverFetch(
	url: string | URL,
	{ timeoutMs = DEFAULT_TIMEOUT_MS, ...init }: ServerFetchInit = {},
): Promise<Response> {
	const headers = new Headers(init.headers);
	if (!headers.has("user-agent")) headers.set("user-agent", "Tingbok");
	return fetch(url, {
		...init,
		headers,
		redirect: "manual",
		signal: AbortSignal.timeout(timeoutMs),
	});
}

/*
 * The connection of a pinned request (`fetchPinned`, `postPinned`): the Node request function of the URL's scheme,
 * and the host, port and path it connects to. Both schemes take the same options, so the pinning (the approved
 * address, the approved family, no pooled socket) is one code path for `https://` and for the plain `http://` that
 * the allow-list names (ADR 0067).
 */
import { request as requestHttp } from "node:http";
import { request as requestHttps } from "node:https";

/** The Node request function for a URL's scheme. */
export function requestFunctionOf(url: URL): typeof requestHttps {
	return (
		url.protocol === "http:" ? requestHttp : requestHttps
	) as typeof requestHttps;
}

/** The scheme, host, port and path a request to `url` connects with. */
export function connectionOf(url: URL): {
	protocol: "http:" | "https:";
	hostname: string;
	port: number;
	path: string;
} {
	const protocol = url.protocol === "http:" ? "http:" : "https:";
	return {
		protocol,
		// `URL` keeps the brackets of an IPv6 literal; the request wants the bare address.
		hostname: url.hostname.replace(/^\[(.*)\]$/, "$1"),
		port:
			url.port === "" ? (protocol === "http:" ? 80 : 443) : Number(url.port),
		path: `${url.pathname}${url.search}`,
	};
}

/*
 * The addresses of the video servers, as an administrator enters them. An address is cleaned before it is kept,
 * so that the providers can append their paths to it.
 */

/** The longest address of a server. */
export const URL_MAX = 500;

function parse(text: string): URL | undefined {
	const trimmed = text.trim();
	if (trimmed.length > URL_MAX || !URL.canParse(trimmed)) return undefined;
	const url = new URL(trimmed);
	const plain =
		url.username === "" &&
		url.password === "" &&
		url.search === "" &&
		url.hash === "";
	return plain ? url : undefined;
}

/** The address of a Jitsi server: `https` and a host, nothing after it. Undefined when `text` is no such address. */
export function jitsiUrlOf(text: string): string | undefined {
	const url = parse(text);
	return url?.protocol === "https:" && url.pathname === "/"
		? url.origin
		: undefined;
}

/**
 * The address of a BigBlueButton server, as `bbb-conf --secret` prints it, with or without the `api` at its end.
 * `http` is accepted here and refused by the host when it is called, unless the operator allowed the server.
 */
export function bigBlueButtonUrlOf(text: string): string | undefined {
	const url = parse(text);
	if (url === undefined || !/^https?:$/.test(url.protocol)) return undefined;
	const path = url.pathname.replace(/\/+$/, "").replace(/\/api$/, "");
	return `${url.origin}${path}`;
}

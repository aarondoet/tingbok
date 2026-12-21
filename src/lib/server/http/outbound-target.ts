/*
 * Where an outgoing request may go (§10.7, the SSRF guard of §12.3, ADR 0067): an `https://` URL, or an `http://`
 * URL whose host the allow-list names for plain HTTP, without credentials, whose host resolves only to public
 * addresses unless the allow-list names the host or allows every private address. The address that was checked is
 * returned, and the request connects to that address only (`fetchPinned`, `postPinned`), so a second DNS answer
 * cannot move the request. Webhooks and every plugin's `ctx.http` use this one check.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { grantFor, type OutboundPolicy } from "./outbound-policy.ts";
import { isPrivateAddress } from "./private-address.ts";

/** The reasons a URL is refused, as stable codes for the admin UI and the plugins. */
export type OutboundProblem =
	"not-a-url" | "not-https" | "credentials" | "private-address" | "unresolved";

export class OutboundTargetError extends Error {
	constructor(readonly problem: OutboundProblem) {
		super(`The outgoing address is refused: ${problem}`);
		this.name = "OutboundTargetError";
	}
}

export type OutboundTarget = {
	url: URL;
	address: string;
	family: 4 | 6;
};

/** Resolves a host to all its addresses; injected so tests do not touch DNS. */
export type Resolver = (
	hostname: string,
) => Promise<readonly { address: string; family: number }[]>;

const defaultResolver: Resolver = (hostname) =>
	dnsLookup(hostname, { all: true, verbatim: true });

/** Checks a URL as an outgoing target and returns the address the request must connect to. */
export async function resolveOutboundTarget(
	value: string,
	{
		policy,
		resolve = defaultResolver,
	}: { policy: OutboundPolicy; resolve?: Resolver },
): Promise<OutboundTarget> {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		throw new OutboundTargetError("not-a-url");
	}
	const grant = grantFor(policy, url);
	// Plain HTTP needs the host to be named for it; any other scheme is refused.
	const schemeOk =
		url.protocol === "https:" || (url.protocol === "http:" && grant.plainHttp);
	if (!schemeOk) throw new OutboundTargetError("not-https");
	if (url.username !== "" || url.password !== "") {
		throw new OutboundTargetError("credentials");
	}
	// `URL` keeps the brackets of an IPv6 literal; the resolver wants the bare address.
	const hostname = url.hostname.replace(/^\[(.*)\]$/, "$1");
	const answers =
		isIP(hostname) !== 0
			? [{ address: hostname, family: isIP(hostname) }]
			: await resolve(hostname).catch(() => {
					throw new OutboundTargetError("unresolved");
				});
	if (answers.length === 0) throw new OutboundTargetError("unresolved");
	if (
		!grant.named &&
		!policy.privateAll &&
		answers.some((answer) => isPrivateAddress(answer.address))
	) {
		throw new OutboundTargetError("private-address");
	}
	const first = answers[0]!;
	return { url, address: first.address, family: first.family === 6 ? 6 : 4 };
}

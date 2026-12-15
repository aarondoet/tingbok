/*
 * Where a webhook may be sent (§10.7, the SSRF guard of §12.3): an HTTPS URL without credentials whose
 * host resolves only to public addresses, unless the instance allows private targets
 * (`WEBHOOK_ALLOW_PRIVATE=1`). The address that was checked is returned, and the request connects to
 * that address only (`postPinned`), so a second DNS answer cannot move the request.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isPrivateAddress } from "./private-address.ts";

/** The reasons a URL is refused, as stable codes for the admin UI. */
export type WebhookTargetProblem =
	| "not-a-url"
	| "not-https"
	| "credentials"
	| "no-host"
	| "private-address"
	| "unresolved";

export class WebhookTargetError extends Error {
	constructor(readonly problem: WebhookTargetProblem) {
		super(`The webhook target is refused: ${problem}`);
		this.name = "WebhookTargetError";
	}
}

export type WebhookTarget = {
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

/** Checks a URL as a webhook target and returns the address the request must connect to. */
export async function resolveWebhookTarget(
	value: string,
	{
		allowPrivate,
		resolve = defaultResolver,
	}: { allowPrivate: boolean; resolve?: Resolver },
): Promise<WebhookTarget> {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		throw new WebhookTargetError("not-a-url");
	}
	if (url.protocol !== "https:") throw new WebhookTargetError("not-https");
	if (url.username !== "" || url.password !== "") {
		throw new WebhookTargetError("credentials");
	}
	// `URL` keeps the brackets of an IPv6 literal; the resolver wants the bare address.
	const hostname = url.hostname.replace(/^\[(.*)\]$/, "$1");
	if (hostname === "") throw new WebhookTargetError("no-host");
	const answers =
		isIP(hostname) !== 0
			? [{ address: hostname, family: isIP(hostname) }]
			: await resolve(hostname).catch(() => {
					throw new WebhookTargetError("unresolved");
				});
	if (answers.length === 0) throw new WebhookTargetError("unresolved");
	if (
		!allowPrivate &&
		answers.some((answer) => isPrivateAddress(answer.address))
	) {
		throw new WebhookTargetError("private-address");
	}
	const first = answers[0]!;
	return { url, address: first.address, family: first.family === 6 ? 6 : 4 };
}

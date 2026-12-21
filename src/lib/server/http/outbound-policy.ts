/*
 * The outbound allow-list (ADR 0067): what `WEBHOOK_ALLOW_PRIVATE` and `CALDAV_ALLOW_PRIVATE` name. A value is
 * off (unset, `0`, `false`), every private address (`1`, `true`, `*`), or a comma-separated list of entries:
 * `host[:port]` names a host (its private addresses are allowed, over https), `http://host[:port]` also allows
 * plain HTTP to it, `*.example.com` names the subdomains of a domain, and `http://*` allows plain HTTP to every
 * host. The list is parsed once at startup; `grantFor` says what one URL is granted under it.
 */

/** One named host of the list. */
export type HostEntry = {
	/** The host name in lower case, or an IP address (an IPv6 one in brackets). */
	host: string;
	/** Whether the entry names the subdomains of `host` (`*.example.com`) and not `host` itself. */
	subdomains: boolean;
	/** The one port the entry is limited to; undefined when every port of the host matches. */
	port: number | undefined;
	/** Whether plain HTTP is allowed to the host (`http://` entry). */
	plainHttp: boolean;
};

/** A parsed allow-list. */
export type OutboundPolicy = {
	/** Every private address may be reached (`*`, or `1`). */
	privateAll: boolean;
	/** Plain HTTP may go to every host (`http://*`). It never admits a private address by itself. */
	httpAll: boolean;
	/** The named hosts. */
	hosts: readonly HostEntry[];
};

/** The policy of an instance with no list: no private address, no plain HTTP. */
export const NO_OUTBOUND_POLICY: OutboundPolicy = {
	privateAll: false,
	httpAll: false,
	hosts: [],
};

/** A list that cannot be read: every problem, each naming the entry it refers to. */
export class OutboundPolicyError extends Error {
	constructor(readonly problems: readonly string[]) {
		super(`The outbound allow-list is invalid: ${problems.join("; ")}`);
		this.name = "OutboundPolicyError";
	}
}

/** What a URL is granted under a policy. */
export type Grant = {
	/** Whether an entry names the URL's host (and port), so its private addresses may be reached. */
	named: boolean;
	/** Whether plain HTTP may be used for the URL. */
	plainHttp: boolean;
};

/** The reason an entry is refused, as text for the operator. */
function refuse(entry: string, reason: string): never {
	throw new Error(`"${entry}" ${reason}`);
}

/** One entry that names a host, with an optional `http://` or `https://` prefix, a port and a `*.` prefix. */
function parseHostEntry(entry: string): HostEntry {
	let rest = entry;
	let plainHttp = false;
	if (rest.startsWith("http://")) {
		plainHttp = true;
		rest = rest.slice("http://".length);
	} else if (rest.startsWith("https://")) {
		rest = rest.slice("https://".length);
	} else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(rest)) {
		refuse(entry, "has a scheme other than http:// or https://");
	}
	let subdomains = false;
	if (rest.startsWith("*.")) {
		subdomains = true;
		rest = rest.slice(2);
	}
	const match = /^(\[[^\]]*\]|[^:/?#@]*)(?::(\d+))?$/.exec(rest);
	if (match === null) {
		refuse(
			entry,
			"is not a host name or address with an optional port (an IPv6 address goes in brackets, and no path or user name is allowed)",
		);
	}
	const [, hostText = "", portText] = match;
	if (hostText === "") refuse(entry, "names no host");
	const port = portText === undefined ? undefined : Number(portText);
	if (port !== undefined && (port < 1 || port > 65535)) {
		refuse(entry, "has a port outside 1-65535");
	}
	const lower = hostText.toLowerCase();
	const isIPv6Literal = /^\[[0-9a-f:.]+\]$/.test(lower);
	if (!isIPv6Literal && !/^[a-z0-9.-]+$/.test(lower)) {
		refuse(entry, "is not a valid host name or address");
	}
	if (subdomains && (isIPv6Literal || /^[0-9.]+$/.test(lower))) {
		refuse(entry, "names an address; a *. entry needs a host name");
	}
	let hostname: string;
	try {
		hostname = new URL(`https://${lower}`).hostname;
	} catch {
		refuse(entry, "is not a valid host name or address");
	}
	// The URL parser normalises some forms (such as a bare number to an IPv4 address); the list must
	// name the host as it will be compared, or the entry would match a different host than it reads.
	if (hostname !== lower) refuse(entry, "is not a valid host name or address");
	return { host: lower, subdomains, port, plainHttp };
}

/**
 * Reads an allow-list without throwing: the policy and the problems of its invalid entries, each naming its entry.
 * Unset, empty, `0` or `false` is the empty policy; `1` or `true` allows every private address; otherwise the value
 * is a comma-separated list.
 */
export function readOutboundPolicy(value: string | undefined): {
	policy: OutboundPolicy;
	problems: readonly string[];
} {
	const text = value?.trim() ?? "";
	if (text === "" || text === "0" || text === "false")
		return { policy: NO_OUTBOUND_POLICY, problems: [] };
	if (text === "1" || text === "true")
		return {
			policy: { ...NO_OUTBOUND_POLICY, privateAll: true },
			problems: [],
		};
	let privateAll = false;
	let httpAll = false;
	const hosts: HostEntry[] = [];
	const problems: string[] = [];
	for (const raw of text.split(",")) {
		const entry = raw.trim();
		if (entry === "*") {
			privateAll = true;
		} else if (entry === "http://*") {
			httpAll = true;
		} else if (entry.startsWith("https://*")) {
			problems.push(
				`"${entry}" is not allowed: write * on its own for every private address`,
			);
		} else {
			try {
				hosts.push(parseHostEntry(entry));
			} catch (error) {
				// Every refusal of `parseHostEntry` is an `Error` whose message names the entry.
				problems.push((error as Error).message);
			}
		}
	}
	return { policy: { privateAll, httpAll, hosts }, problems };
}

/**
 * Reads an allow-list, or throws an `OutboundPolicyError` that lists every problem of it.
 */
export function parseOutboundPolicy(value: string | undefined): OutboundPolicy {
	const { policy, problems } = readOutboundPolicy(value);
	if (problems.length > 0) throw new OutboundPolicyError(problems);
	return policy;
}

/** The port a URL uses: its own, or the default of its scheme. */
function portOf(url: URL): number {
	if (url.port !== "") return Number(url.port);
	return url.protocol === "http:" ? 80 : 443;
}

/** Whether an entry matches the host and port of a URL. */
function entryMatches(entry: HostEntry, url: URL): boolean {
	const hostname = url.hostname;
	const hostOk = entry.subdomains
		? hostname.endsWith(`.${entry.host}`)
		: hostname === entry.host;
	return hostOk && (entry.port === undefined || entry.port === portOf(url));
}

/** What a URL is granted under a policy. */
export function grantFor(policy: OutboundPolicy, url: URL): Grant {
	const matching = policy.hosts.filter((entry) => entryMatches(entry, url));
	return {
		named: matching.length > 0,
		plainHttp: policy.httpAll || matching.some((entry) => entry.plainHttp),
	};
}

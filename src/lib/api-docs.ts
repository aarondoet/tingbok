/*
 * The view model of the REST API documentation page: the operations of the OpenAPI document, grouped
 * by tag, with the access each one accepts. The page passes the document in; the texts that describe
 * an endpoint are chosen here, so the page has no branches of its own.
 */
import { m } from "#lib/i18n/generated/messages.js";

/** How an operation's security requirements admit callers. */
export type Access = "anyone" | "both" | "key" | "session";

/** One endpoint as the page lists it. */
export type EndpointView = {
	method: string;
	path: string;
	summary: string;
	/** The permission the endpoint needs, or undefined for none. */
	permission: string | undefined;
	access: Access;
};

/** One tag of the document with its endpoints. */
export type GroupView = { tag: string; endpoints: EndpointView[] };

type Requirement = Record<string, unknown>;
type Operation = {
	summary?: string;
	tags?: string[];
	security?: Requirement[];
	"x-permission"?: string;
};

/** The access an operation's security list admits: an empty requirement means anonymous callers too. */
export function accessOf(security: readonly Requirement[] | undefined): Access {
	if (
		!security ||
		security.length === 0 ||
		security.some((r) => Object.keys(r).length === 0)
	) {
		return "anyone";
	}
	const bearer = security.some((r) => "bearerAuth" in r);
	const cookie = security.some((r) => "cookieAuth" in r);
	if (bearer && cookie) return "both";
	return bearer ? "key" : "session";
}

/** The endpoints of an OpenAPI document, grouped by their first tag, in document order. */
export function groupsOf(document: Record<string, unknown>): GroupView[] {
	const groups = new Map<string, EndpointView[]>();
	const paths = (document.paths ?? {}) as Record<
		string,
		Record<string, Operation>
	>;
	for (const [path, methods] of Object.entries(paths)) {
		for (const [method, operation] of Object.entries(methods)) {
			const tag = operation.tags?.[0] ?? "";
			const endpoints = groups.get(tag) ?? [];
			endpoints.push({
				method: method.toUpperCase(),
				path,
				summary: operation.summary ?? "",
				permission: operation["x-permission"],
				access: accessOf(operation.security),
			});
			groups.set(tag, endpoints);
		}
	}
	return [...groups].map(([tag, endpoints]) => ({ tag, endpoints }));
}

/** The callers an endpoint accepts, as text. */
export function accessText(access: Access): string {
	if (access === "key") return m.api_docs_accepts_key();
	if (access === "session") return m.api_docs_accepts_session();
	if (access === "both") return m.api_docs_accepts_both();
	return m.api_docs_accepts_anyone();
}

/** The permission an endpoint needs, as text. */
export function permissionText(permission: string | undefined): string {
	return permission ?? m.api_docs_permission_none();
}

/** The method and path of an endpoint, as one line. */
export function endpointLabel(
	endpoint: Pick<EndpointView, "method" | "path">,
): string {
	return `${endpoint.method} ${endpoint.path}`;
}

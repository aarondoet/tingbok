/*
 * `ctx.http` for one plugin: every outgoing request goes through the outgoing target check (HTTPS, or plain HTTP
 * where the allow-list names the host; no credentials; public addresses unless the allow-list names the host or
 * allows every private address), then connects to the address the check approved. The plugin passes the method,
 * headers, body and timeout; redirects are never followed.
 */
import type { OutboundHttp } from "@tingbok/plugin-sdk";
import type { OutboundPolicy } from "#lib/server/http/outbound-policy.ts";
import {
	fetchPinned,
	PINNED_FETCH_TIMEOUT_MS,
} from "#lib/server/http/pinned-fetch.ts";
import {
	type Resolver,
	resolveOutboundTarget,
	type OutboundTarget,
} from "#lib/server/http/outbound-target.ts";

/** Sends a request to an approved target (the production one is `fetchPinned`). */
export type PinnedSend = (
	target: OutboundTarget,
	request: {
		method: string;
		headers: Record<string, string>;
		body?: string | Uint8Array;
	},
	options: { timeoutMs: number },
) => Promise<Response>;

export type OutboundHttpDeps = {
	policy: OutboundPolicy;
	resolve?: Resolver;
	send?: PinnedSend;
};

/** The request body as bytes or text; other body kinds are not sent by plugins. */
function bodyOf(
	body: BodyInit | null | undefined,
): string | Uint8Array | undefined {
	if (body === undefined || body === null) return undefined;
	if (typeof body === "string") return body;
	if (body instanceof Uint8Array) return body;
	if (body instanceof ArrayBuffer) return new Uint8Array(body);
	throw new TypeError("A plugin's outgoing request body must be text or bytes");
}

/** The request headers as a plain record, names in lower case. */
function headersOf(headers: HeadersInit | undefined): Record<string, string> {
	return Object.fromEntries(new Headers(headers));
}

/** The host's `ctx.http` for one plugin. */
export function pluginOutboundHttp({
	policy,
	resolve,
	send = (target, request, options) =>
		fetchPinned(target, request, { timeoutMs: options.timeoutMs }),
}: OutboundHttpDeps): OutboundHttp {
	return {
		fetch: async (url, init = {}) => {
			const target = await resolveOutboundTarget(url.toString(), {
				policy,
				...(resolve === undefined ? {} : { resolve }),
			});
			const body = bodyOf(init.body);
			return send(
				target,
				{
					method: init.method ?? "GET",
					headers: headersOf(init.headers),
					...(body === undefined ? {} : { body }),
				},
				{ timeoutMs: init.timeoutMs ?? PINNED_FETCH_TIMEOUT_MS },
			);
		},
	};
}

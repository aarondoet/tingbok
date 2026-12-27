import type { IncomingMessage } from "node:http";

/**
 * The address of the client behind a WebSocket upgrade, by the rules of adapter-node for requests: the connection's,
 * or the one in the header `ADDRESS_HEADER`; of `X-Forwarded-For` the entry `XFF_DEPTH` places from the end. Undefined
 * when the header does not give one.
 */
export function clientAddress(
	req: Pick<IncomingMessage, "headers" | "socket">,
	env: { ADDRESS_HEADER?: string; XFF_DEPTH?: string },
): string | undefined {
	const header = env.ADDRESS_HEADER?.toLowerCase();
	if (!header) return req.socket.remoteAddress;
	const value = req.headers[header]?.toString();
	if (header !== "x-forwarded-for") return value;
	return value
		?.split(",")
		.at(-Number.parseInt(env.XFF_DEPTH || "1"))
		?.trim();
}

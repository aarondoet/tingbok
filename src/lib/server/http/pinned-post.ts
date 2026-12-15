/*
 * The one outgoing request of the webhooks: an HTTPS POST that connects to the address the target
 * check approved (`WebhookTarget.address`), with a timeout, no redirects (a 3xx answer is the answer),
 * and a cap on how much of the response is read. Only the start of the answer is kept, as a snippet.
 */
import { request } from "node:https";
import type { WebhookTarget } from "./webhook-target.ts";

/** How long a delivery may take, in milliseconds. */
export const DELIVERY_TIMEOUT_MS = 10_000;
/** How much of the receiver's answer is read at most, in bytes. */
export const MAX_RESPONSE_BYTES = 4096;
/** How much of the answer is kept as the delivery's snippet, in characters. */
export const SNIPPET_LENGTH = 512;

export type PinnedResponse = { status: number; snippet: string };

export type PinnedPostOptions = {
	headers: Record<string, string>;
	body: string;
	timeoutMs?: number;
	/** A certificate authority to trust besides the system's (tests only). */
	ca?: string | Buffer;
};

/** Sends the body to the approved address; resolves with the status and the answer's start. */
export function postPinned(
	{ url, address, family }: WebhookTarget,
	{
		headers,
		body,
		timeoutMs = DELIVERY_TIMEOUT_MS,
		ca,
	}: PinnedPostOptions,
): Promise<PinnedResponse> {
	return new Promise((resolve, reject) => {
		const req = request(
			{
				protocol: "https:",
				hostname: url.hostname.replace(/^\[(.*)\]$/, "$1"),
				port: url.port === "" ? 443 : Number(url.port),
				path: `${url.pathname}${url.search}`,
				method: "POST",
				headers: {
					...headers,
					"content-length": String(Buffer.byteLength(body)),
				},
				// Connect to the checked address, whatever DNS says now.
				// No pooled connection: the pool is keyed by host name, so a reused socket could reach an
				// address that was not approved for this delivery.
				agent: false,
				lookup: (_host, options, callback) => {
					// Node asks for every address when it races IPv4 and IPv6; the one checked is the answer.
					if (options.all) callback(null, [{ address, family }]);
					else callback(null, address, family);
				},
				ca,
			},
			(res) => {
				const chunks: Buffer[] = [];
				let size = 0;
				res.on("data", (chunk: Buffer) => {
					size += chunk.length;
					if (size > MAX_RESPONSE_BYTES) {
						const room = chunk.length - (size - MAX_RESPONSE_BYTES);
						if (room > 0) chunks.push(chunk.subarray(0, room));
						res.destroy();
						return;
					}
					chunks.push(chunk);
				});
				const finish = () => {
					resolve({
						status: res.statusCode ?? 0,
						snippet: Buffer.concat(chunks)
							.toString("utf8")
							.slice(0, SNIPPET_LENGTH),
					});
				};
				res.on("end", finish);
				res.on("close", finish);
				res.on("error", () => undefined);
			},
		);
		req.setTimeout(timeoutMs, () => {
			req.destroy(new Error("The receiver did not answer in time"));
		});
		req.on("error", reject);
		req.end(body);
	});
}

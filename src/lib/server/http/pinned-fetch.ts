/*
 * A request to an approved target (`OutboundTarget`, from `resolveOutboundTarget`): an HTTP or HTTPS request that
 * connects to the address the target check approved, with a timeout, no redirects (a 3xx answer is the
 * answer) and a cap on the body. It returns a standard `Response`, so a plugin's `ctx.http.fetch` and the
 * libraries that take a `fetch` both work with it. `postPinned` is the webhooks' narrower form.
 */
import { connectionOf, requestFunctionOf } from "./pinned-request.ts";
import type { OutboundTarget } from "./outbound-target.ts";

/** How long a request may take by default, in milliseconds. */
export const PINNED_FETCH_TIMEOUT_MS = 10_000;
/** How much of a response body is read at most, in bytes; a longer answer is refused. */
export const PINNED_FETCH_MAX_BYTES = 32 * 1024 * 1024;

/** A response body larger than `PINNED_FETCH_MAX_BYTES`. */
export class ResponseTooLargeError extends Error {
	override name = "ResponseTooLargeError";

	constructor() {
		super("The response is larger than the limit");
	}
}

export type PinnedFetchOptions = {
	timeoutMs?: number;
	/** A certificate authority to trust besides the system's (tests only). */
	ca?: string | Buffer;
};

/** Status codes whose answer has no body. */
const NULL_BODY_STATUS = new Set([101, 103, 204, 205, 304]);

/** Sends the request to the approved address and resolves with its answer as a `Response`. */
export function fetchPinned(
	{ url, address, family }: OutboundTarget,
	{
		method = "GET",
		headers = {},
		body,
	}: {
		method?: string;
		headers?: Record<string, string>;
		body?: Uint8Array | string | null;
	},
	{ timeoutMs = PINNED_FETCH_TIMEOUT_MS, ca }: PinnedFetchOptions = {},
): Promise<Response> {
	const payload =
		body === undefined || body === null
			? undefined
			: typeof body === "string"
				? Buffer.from(body, "utf8")
				: Buffer.from(body);
	return new Promise((resolve, reject) => {
		const req = requestFunctionOf(url)(
			{
				...connectionOf(url),
				method,
				headers:
					payload === undefined
						? headers
						: { ...headers, "content-length": String(payload.byteLength) },
				// Connect to the checked address, whatever DNS says now, and never reuse a pooled socket:
				// the pool is keyed by host name.
				agent: false,
				family,
				lookup: (_host, _options, callback) => {
					callback(null, address, family);
				},
				ca,
			},
			(res) => {
				const chunks: Buffer[] = [];
				let size = 0;
				res.on("data", (chunk: Buffer) => {
					size += chunk.length;
					if (size > PINNED_FETCH_MAX_BYTES) {
						res.destroy(new ResponseTooLargeError());
						return;
					}
					chunks.push(chunk);
				});
				res.on("error", reject);
				res.on("end", () => {
					const status = Number(res.statusCode);
					const headersOut = new Headers();
					// The raw list keeps every header in order, repeated ones included (`Set-Cookie`).
					for (let i = 0; i < res.rawHeaders.length; i += 2) {
						headersOut.append(
							String(res.rawHeaders[i]),
							String(res.rawHeaders[i + 1]),
						);
					}
					const bytes = Buffer.concat(chunks);
					resolve(
						new Response(
							NULL_BODY_STATUS.has(status) ? null : new Uint8Array(bytes),
							{ status, headers: headersOut },
						),
					);
				});
			},
		);
		req.setTimeout(timeoutMs, () => {
			req.destroy(new Error("The server did not answer in time"));
		});
		req.on("error", reject);
		req.end(payload);
	});
}

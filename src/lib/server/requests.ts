/**
 * Request logging and request IDs. Every request runs in its own context (#lib/server/request-context.ts)
 * whose ID appears in each line it logs and in the `x-request-id` response header. A caller may send
 * its own ID; it is kept only when it has the format of a generated one, so a client cannot write
 * arbitrary text into the logs. The request line names the route pattern (never the URL, which may
 * carry tokens) and no headers or cookies.
 */
import type { Handle } from "@sveltejs/kit/hooks";
import { uuidv7 } from "./db/uuid.ts";
import { recordRequest } from "./metrics.ts";
import { logger } from "./log.ts";
import { runInRequest } from "./request-context.ts";

const REQUEST_ID = /^[A-Za-z0-9._-]{1,64}$/;

/** The ID for a request: the caller's when it is well formed, otherwise a new one. */
export function requestIdFrom(header: string | null): string {
	return header !== null && REQUEST_ID.test(header) ? header : uuidv7();
}

/** Routes that monitors and load balancers poll; their request lines are logged at debug. */
const PROBE_ROUTES = new Set(["/healthz", "/readyz", "/metrics"]);

export const handleRequests: Handle = ({ event, resolve }) => {
	const requestId = requestIdFrom(event.request.headers.get("x-request-id"));
	return runInRequest({ requestId }, async () => {
		const started = performance.now();
		let status = 500;
		try {
			const response = await resolve(event);
			status = response.status;
			response.headers.set("x-request-id", requestId);
			return response;
		} finally {
			const route = event.route.id ?? "unmatched";
			const seconds = (performance.now() - started) / 1000;
			recordRequest(route, status, seconds);
			const line = {
				method: event.request.method,
				route,
				status,
				durationMs: Math.round(seconds * 1000),
			};
			if (PROBE_ROUTES.has(route)) logger.debug(line, "Request");
			else logger.info(line, "Request");
		}
	});
};

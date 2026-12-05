/**
 * The request being handled, carried through the asynchronous calls it makes (Node's
 * AsyncLocalStorage). Each request has its own context, so no state is shared between requests or
 * between instances. The logger reads the request ID from it, so every line written while a
 * request runs names that request (#lib/server/requests.ts sets it).
 */
import { AsyncLocalStorage } from "node:async_hooks";

export type RequestContext = { requestId: string };

const store = new AsyncLocalStorage<RequestContext>();

/** Runs `fn` with the request's context; everything it starts inherits it. */
export function runInRequest<T>(context: RequestContext, fn: () => T): T {
	return store.run(context, fn);
}

/** The ID of the request being handled, or undefined outside a request. */
export function currentRequestId(): string | undefined {
	return store.getStore()?.requestId;
}

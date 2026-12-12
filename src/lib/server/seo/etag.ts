/*
 * The validator of a public page (SPEC §10.9): a strong hash of everything the page shows to one kind
 * of reader. It covers the page itself, its head, the indexing decision and the settings version, so a
 * revalidating cache picks up a change at once. The language and the sign-in state are in it too,
 * because they change the frame around the protocol.
 */
import { createHash } from "node:crypto";
import type { Handle } from "@sveltejs/kit/hooks";

export type PublicPageValidator = {
	/** Everything the page renders for this reader, serialised. */
	readonly body: unknown;
	readonly indexing: "index" | "noindex";
	readonly settingsVersion: number;
	readonly locale: string;
	readonly signedIn: boolean;
};

/** The `ETag` header value of a public page. */
export function publicPageEtag(input: PublicPageValidator): string {
	const hash = createHash("sha256")
		.update(JSON.stringify(input))
		.digest("base64url");
	return `"${hash}"`;
}

/** Whether an `If-None-Match` header names the entity tag (weak comparison, `*` matches anything). */
function matches(requested: string, etag: string): boolean {
	const strip = (tag: string) => tag.trim().replace(/^W\//, "");
	if (requested.trim() === "*") return true;
	return requested
		.split(",")
		.some((candidate) => strip(candidate) === strip(etag));
}

/**
 * Answers `304 Not Modified` for a GET whose response carries an `ETag` that the request already has,
 * keeping the response's headers. Any other response is returned as it is.
 */
export async function notModifiedIfMatches(
	request: Request,
	response: Response,
): Promise<Response> {
	const etag = response.headers.get("etag");
	const requested = request.headers.get("if-none-match");
	if (
		request.method !== "GET" ||
		response.status !== 200 ||
		etag === null ||
		requested === null ||
		!matches(requested, etag)
	) {
		return response;
	}
	await response.body?.cancel();
	return new Response(null, { status: 304, headers: response.headers });
}

/** The hook that applies `notModifiedIfMatches` to every response. */
export const handleConditional: Handle = async ({ event, resolve }) =>
	notModifiedIfMatches(event.request, await resolve(event));

/*
 * The check against forged form posts. A browser sends some requests to another website without asking first:
 * those with the content type of a form, or with none. Such a request to this app must come from the app's own
 * origin. The rule is the one of SvelteKit, whose own check is switched off in `vite.config.ts`, because it has no
 * exception: a plugin's route that needs no sign-in also takes them without an `Origin`, as the servers of other
 * services send them. A browser always names the origin of a post to another website, so a forged one never
 * lacks it.
 *
 * Remote functions are not affected: SvelteKit checks them on its own, whatever is configured here.
 */
import { json, text } from "@sveltejs/kit";
import type { Handle } from "@sveltejs/kit/hooks";

const CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** The content types a page may post to another website without a preflight request, and SvelteKit's own form type. */
const UNASKED_TYPES = new Set([
	"",
	"application/x-www-form-urlencoded",
	"multipart/form-data",
	"text/plain",
	"text/ping",
	"application/x-sveltekit-formdata",
]);

/** Whether another website could have made a visitor's browser send this request. */
export function mayBeForged(
	request: Pick<Request, "method" | "headers">,
	ownOrigin: string,
): boolean {
	const type = (request.headers.get("content-type") ?? "").split(";", 1)[0]!;
	return (
		CHANGING_METHODS.has(request.method) &&
		UNASKED_TYPES.has(type.trim().toLowerCase()) &&
		request.headers.get("origin") !== ownOrigin
	);
}

/**
 * Refuses requests that may be forged. `takesWithoutOrigin` names the ones that are let through when they have no
 * `Origin` at all; whoever answers those must not take them for the signed-in user (`mayBeForged` tells them apart).
 */
export function originCheck({
	enabled,
	takesWithoutOrigin,
}: {
	/** Off in development, as SvelteKit's check is, where the address often differs from the app's own. */
	enabled: boolean;
	takesWithoutOrigin(event: Parameters<Handle>[0]["event"]): boolean;
}): Handle {
	return ({ event, resolve }) => {
		const { request, url } = event;
		if (
			!enabled ||
			!mayBeForged(request, url.origin) ||
			(!request.headers.has("origin") && takesWithoutOrigin(event))
		) {
			return resolve(event);
		}
		const message = `Cross-site ${request.method} form submissions are forbidden`;
		return request.headers.get("accept") === "application/json"
			? json({ message }, { status: 403 })
			: text(message, { status: 403 });
	};
}

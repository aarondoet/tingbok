/*
 * Typed errors on the server: `raise(code)` ends the request with the code's status and a message
 * in the request's language, and `handleError` gives invalid remote-function input its code.
 */
import { error } from "@sveltejs/kit";
import type { HandleServerError } from "@sveltejs/kit/hooks";
import { ERROR_STATUS, type ErrorCode, errorMessages } from "#lib/errors.ts";
import { DEFAULT_LOCALE } from "#lib/i18n/locales.ts";
import { type Logger, logger } from "./log.ts";

/** The error's text in the request's language. A job of a plugin has no request: its refusals are in English. */
function messageOf(code: ErrorCode): string {
	try {
		return errorMessages[code]();
	} catch {
		return errorMessages[code]({}, { locale: DEFAULT_LOCALE });
	}
}

/** Ends the request with a typed error: `App.Error` with `code` and a localised `message`. */
export function raise(code: ErrorCode): never {
	error(ERROR_STATUS[code], { code, message: messageOf(code) });
}

/**
 * The server's `handleError` hook. Input that fails a remote function's schema becomes the typed
 * error `invalid-input` (forms report their field issues instead). Unexpected errors are logged;
 * the client sees only SvelteKit's generic message.
 */
export function createHandleError(
	log: Pick<Logger, "error"> = logger,
): HandleServerError {
	return (caught) => {
		if (caught.kind === "validation") {
			return {
				code: "invalid-input",
				message: errorMessages["invalid-input"](),
			};
		}
		if (caught.kind === "unknown") {
			log.error(
				{ err: caught.error, path: caught.event.url.pathname },
				"Unexpected error while handling a request",
			);
		}
		return undefined;
	};
}

export const handleError: HandleServerError = createHandleError();

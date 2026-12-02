import { m } from "#lib/i18n/generated/messages.js";

/** The heading and text of the error page for an HTTP status, as messages. */
export type ErrorTexts = { title: () => string; text: () => string };

/** Picks the error page's texts: not found, no access, a server error, or any other error. */
export function errorTexts(status: number): ErrorTexts {
	if (status === 404) {
		return { title: m.error_not_found_title, text: m.error_not_found_text };
	}
	if (status === 403) {
		return { title: m.error_forbidden_title, text: m.error_forbidden_text };
	}
	if (status >= 500) {
		return { title: m.error_server_title, text: m.error_server_text };
	}
	return { title: m.error_other_title, text: m.error_other_text };
}

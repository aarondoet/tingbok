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

/**
 * The codes of typed errors with their HTTP status. A typed error is thrown on the server
 * (`raise(code)` in `#lib/server/errors.ts`) and reaches the client as `App.Error` with its `code`
 * and a message in the request's language.
 */
export const ERROR_STATUS = {
	"invalid-input": 400,
	unauthenticated: 401,
	forbidden: 403,
	"plugin-not-found": 404,
	"plugin-blocked": 409,
	"plugin-still-enabled": 409,
	"plugin-migration-failed": 500,
	"meeting-type-not-found": 404,
	"meeting-type-has-protocols": 409,
	"protocol-not-found": 404,
	"version-not-found": 404,
	"protocol-read-only": 409,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

/** The message for each typed error. */
export const errorMessages: Record<ErrorCode, () => string> = {
	"invalid-input": m.error_code_invalid_input,
	unauthenticated: m.error_code_unauthenticated,
	forbidden: m.error_code_forbidden,
	"plugin-not-found": m.error_code_plugin_not_found,
	"plugin-blocked": m.error_code_plugin_blocked,
	"plugin-still-enabled": m.error_code_plugin_still_enabled,
	"plugin-migration-failed": m.error_code_plugin_migration_failed,
	"meeting-type-not-found": m.error_code_meeting_type_not_found,
	"meeting-type-has-protocols": m.error_code_meeting_type_has_protocols,
	"protocol-not-found": m.error_code_protocol_not_found,
	"version-not-found": m.error_code_version_not_found,
	"protocol-read-only": m.error_code_protocol_read_only,
};

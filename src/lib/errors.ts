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
	"plugin-has-dependants": 409,
	"protocol-frozen": 409,
	"plugin-migration-failed": 500,
	"meeting-type-not-found": 404,
	"meeting-type-has-protocols": 409,
	"protocol-not-found": 404,
	"version-not-found": 404,
	"protocol-read-only": 409,
	"invalid-transition": 409,
	"protocol-changed": 409,
	"publish-blocked": 409,
	"publish-changed": 409,
	"attachment-not-found": 404,
	"attachment-name-taken": 409,
	"attachment-invalid-name": 400,
	"attachment-too-large": 413,
	"attachment-type-not-allowed": 415,
	"template-not-found": 404,
	"template-name-taken": 409,
	"template-asset-not-found": 404,
	"hook-aborted": 409,
	"action-refused": 409,
	"seo-settings-changed": 409,
	"agenda-item-not-found": 404,
	"append-changes-agenda": 400,
	"agenda-locked": 409,
	"nesting-refused": 400,
	"export-not-found": 404,
	"export-unavailable": 409,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

/** The message for each typed error. */
export const errorMessages: Record<ErrorCode, typeof m.error_code_forbidden> = {
	"invalid-input": m.error_code_invalid_input,
	unauthenticated: m.error_code_unauthenticated,
	forbidden: m.error_code_forbidden,
	"plugin-not-found": m.error_code_plugin_not_found,
	"plugin-blocked": m.error_code_plugin_blocked,
	"plugin-still-enabled": m.error_code_plugin_still_enabled,
	"plugin-has-dependants": m.error_code_plugin_has_dependants,
	"protocol-frozen": m.error_code_protocol_frozen,
	"plugin-migration-failed": m.error_code_plugin_migration_failed,
	"meeting-type-not-found": m.error_code_meeting_type_not_found,
	"meeting-type-has-protocols": m.error_code_meeting_type_has_protocols,
	"protocol-not-found": m.error_code_protocol_not_found,
	"version-not-found": m.error_code_version_not_found,
	"protocol-read-only": m.error_code_protocol_read_only,
	"invalid-transition": m.error_code_invalid_transition,
	"protocol-changed": m.error_code_protocol_changed,
	"publish-blocked": m.error_code_publish_blocked,
	"publish-changed": m.error_code_publish_changed,
	"attachment-not-found": m.error_code_attachment_not_found,
	"attachment-name-taken": m.error_code_attachment_name_taken,
	"attachment-invalid-name": m.error_code_attachment_invalid_name,
	"attachment-too-large": m.error_code_attachment_too_large,
	"attachment-type-not-allowed": m.error_code_attachment_type_not_allowed,
	"template-not-found": m.error_code_template_not_found,
	"template-name-taken": m.error_code_template_name_taken,
	"template-asset-not-found": m.error_code_template_asset_not_found,
	"hook-aborted": m.error_code_hook_aborted,
	"action-refused": m.error_code_action_refused,
	"seo-settings-changed": m.error_code_seo_settings_changed,
	"agenda-item-not-found": m.error_code_agenda_item_not_found,
	"append-changes-agenda": m.error_code_append_changes_agenda,
	"agenda-locked": m.error_code_agenda_locked,
	"nesting-refused": m.error_code_nesting_refused,
	"export-not-found": m.error_code_export_not_found,
	"export-unavailable": m.error_code_export_unavailable,
};

/** A failed remote call as SvelteKit rejects it: the status, and the body a typed error carries. */
type Failure = { status?: unknown; body?: { message?: unknown } };

/**
 * The text to show for a failed remote call: the message its typed error carries (a plugin's refusal
 * reason, or the code's own message), else the text of its status. A failure that is not an HTTP
 * error (no status) gets the generic text.
 */
export function failureText(caught: unknown): string {
	const failure: Failure =
		typeof caught === "object" && caught !== null ? caught : {};
	if (typeof failure.body?.message === "string") return failure.body.message;
	return errorTexts(
		typeof failure.status === "number" ? failure.status : 0,
	).text();
}

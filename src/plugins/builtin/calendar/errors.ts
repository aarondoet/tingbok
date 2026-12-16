/*
 * The text of an error an action answered with. The server names the failure with a code (its message); a code
 * the form does not know falls back to the generic text, so no server text is shown raw.
 */
import { m } from "./i18n.gen.js";

const CODES: Record<string, () => string> = {
	"sign-in-required": () => m.error_sign_in_required(),
	"account-unreachable": () => m.error_account_unreachable(),
	"account-address-refused": () => m.error_account_address_refused(),
	"password-required": () => m.error_password_required(),
	"calendar-not-found": () => m.error_calendar_not_found(),
	"default-needs-push": () => m.error_default_needs_push(),
	"source-kind-unknown": () => m.error_source_kind_unknown(),
	"account-not-found": () => m.error_account_not_found(),
	"calendar-not-shared": () => m.error_calendar_not_shared(),
	"block-invalid": () => m.error_block_invalid(),
	"protocol-not-found": () => m.error_protocol_not_found(),
	forbidden: () => m.error_forbidden(),
};

/** The text to show for an error an action threw. */
export function errorText(error: unknown): string {
	const code = error instanceof Error ? error.message : "";
	return (CODES[code] ?? (() => m.error_generic()))();
}

import { m } from "./i18n.gen.js";

const messages: Record<string, () => string> = {
	"unknown-dataset": m.error_unknown_dataset,
	"invalid-policies": m.error_invalid_policies,
	"unknown-protocol": m.error_unknown_protocol,
	"already-held": m.error_already_held,
	"not-found": m.error_not_found,
	busy: m.error_busy,
};

/** The text for the code of a refused action, or for a call that failed. */
export function errorText(code?: string): string {
	return (messages[code ?? ""] ?? m.error_generic)();
}

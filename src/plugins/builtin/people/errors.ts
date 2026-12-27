import type { I18nKey } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";

const messages: Record<string, I18nKey> = {
	"not-found": m.error_not_found,
	"handle-invalid": m.error_handle_invalid,
	"user-not-found": m.error_user_not_found,
	"user-linked": m.error_user_linked,
	"not-linkable": m.error_not_linkable,
	"merge-same": m.error_merge_same,
	"merge-cycle": m.error_merge_cycle,
	forgotten: m.error_forgotten,
	"group-member-unknown": m.error_group_member_unknown,
	merged: m.error_merged,
	"export-busy": m.error_export_busy,
	"field-unknown": m.error_field_unknown,
};

/**
 * The text for the code of a refused action; `reasons` are the texts of the plugins that objected, or the name of the
 * field whose value is wrong.
 */
export function errorText(
	code: string,
	reasons?: readonly string[] | undefined,
	handle = "",
): string {
	if (code === "handle-taken") return m.error_handle_taken({ handle });
	const named = (reasons ?? []).join(", ");
	if (code === "archive-denied") {
		return m.error_archive_denied({ reasons: named });
	}
	if (code === "merge-denied") return m.error_merge_denied({ reasons: named });
	if (code === "forget-denied") {
		return m.error_forget_denied({ reasons: named });
	}
	if (code === "field-denied") return named;
	if (code === "field-invalid") return m.error_field_invalid({ field: named });
	if (code === "field-too-long") {
		return m.error_field_too_long({ field: named });
	}
	return (messages[code] ?? m.error_generic)();
}

/** Why a change another plugin asked for is refused, as a message without inputs: that plugin's own words, if any. */
export function refusalReason({
	code,
	denials,
}: {
	code: string;
	denials: readonly { reason: I18nKey }[];
}): I18nKey {
	if (code === "handle-taken") return m.refusal_handle_taken;
	if (code === "field-invalid" || code === "field-too-long") {
		return m.refusal_field_value;
	}
	return denials[0]?.reason ?? messages[code] ?? m.error_generic;
}

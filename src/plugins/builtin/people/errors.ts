import { m } from "./i18n.gen.js";

const messages: Record<string, () => string> = {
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
};

/** The text for the code of a refused action; `reasons` are the texts of a denied archiving. */
export function errorText(
	code: string,
	reasons?: readonly string[] | undefined,
	handle = "",
): string {
	if (code === "handle-taken") return m.error_handle_taken({ handle });
	if (code === "archive-denied") {
		return m.error_archive_denied({ reasons: (reasons ?? []).join(", ") });
	}
	return (messages[code] ?? m.error_generic)();
}

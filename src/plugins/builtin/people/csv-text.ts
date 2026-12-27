/* The texts for the results of a CSV import. */
import { MAX_CSV_BYTES, MAX_CSV_ROWS } from "./csv-decode.ts";
import type { CsvFileError } from "./csv.ts";
import type { RowReason, RowReport, RowStatus } from "./csv-import.ts";
import { m } from "./i18n.gen.js";
import type { PersonKind } from "./schema.ts";

/** Why nothing was read: what the server answers, and what the page finds itself. */
export type CsvFailureCode = CsvFileError | "conflict" | "too-large" | "failed";

/** The text for a file that cannot be read or imported; `row` is where its quotation marks go wrong. */
export function fileErrorText(code: CsvFailureCode, row?: number): string {
	const texts: Record<CsvFailureCode, () => string> = {
		empty: m.csv_file_empty,
		"not-text": m.csv_file_not_text,
		"no-columns": m.csv_file_no_columns,
		"duplicate-column": m.csv_file_duplicate_column,
		malformed: () => m.csv_file_malformed({ row: String(row) }),
		"too-many-rows": () => m.csv_file_too_many_rows({ rows: MAX_CSV_ROWS }),
		"too-large": () => m.csv_file_too_large({ size: MAX_CSV_BYTES / 1024 }),
		conflict: m.csv_file_conflict,
		failed: m.csv_file_failed,
	};
	return texts[code]();
}

export function kindText(kind: PersonKind): string {
	return {
		member: m.kind_member,
		guest: m.kind_guest,
		contact: m.kind_contact,
	}[kind]();
}

export function statusText(status: RowStatus): string {
	return {
		create: m.csv_status_create,
		update: m.csv_status_update,
		skipped: m.csv_status_skipped,
		error: m.csv_status_error,
	}[status]();
}

/** What a row changes, or why it changes nothing; empty for a new person or member. */
export function detailsText({
	reason,
	detail = "",
	changed,
}: Pick<RowReport, "reason" | "detail" | "changed">): string {
	if (changed) return m.csv_changed({ columns: changed.join(", ") });
	if (!reason) return "";
	const texts: Record<RowReason, () => string> = {
		unchanged: m.csv_reason_unchanged,
		archived: m.csv_reason_archived,
		"archived-in-file": m.csv_reason_archived_in_file,
		forgotten: m.csv_reason_forgotten,
		"group-archived": m.csv_reason_group_archived,
		overflow: m.csv_reason_overflow,
		"no-identity": m.csv_reason_no_identity,
		invalid: () => m.csv_reason_invalid({ column: detail }),
		"too-long": () => m.csv_reason_too_long({ column: detail }),
		duplicate: () => m.csv_reason_duplicate({ row: detail }),
		"group-handle": m.csv_reason_group_handle,
		"handle-differs": () => m.csv_reason_handle_differs({ name: detail }),
		"ambiguous-email": m.csv_reason_ambiguous_email,
		"ambiguous-name": m.csv_reason_ambiguous_name,
		"kind-differs": () =>
			m.csv_reason_kind_differs({ kind: kindText(detail as PersonKind) }),
		"email-taken": () => m.csv_reason_email_taken({ name: detail }),
		"name-missing": m.csv_reason_name_missing,
		"member-email-missing": m.csv_reason_member_email_missing,
		"account-missing": m.csv_reason_account_missing,
		"account-ambiguous": m.csv_reason_account_ambiguous,
		"account-linked": () => m.csv_reason_account_linked({ name: detail }),
		"group-missing": m.csv_reason_group_missing,
		"group-is-person": () => m.csv_reason_group_is_person({ name: detail }),
		"group-name-missing": m.csv_reason_group_name_missing,
		"person-unknown": m.csv_reason_person_unknown,
		"field-denied": () => m.csv_reason_field_denied({ reason: detail }),
	};
	return texts[reason]();
}

import * as v from "valibot";
import { AUDIT_ACTOR_KINDS } from "#lib/audit/actor-kinds.ts";
import { vPlainDate } from "#lib/time/valibot.ts";

/** A text field of the audit filter; blank means no filter. */
const text = v.optional(v.pipe(v.string(), v.trim(), v.maxLength(200)), "");

/** A calendar day of the date range, or blank. */
const day = v.optional(v.union([v.literal(""), vPlainDate()]), "");

/** The chain position of the last entry on the previous page, or blank. */
const position = v.optional(
	v.union([v.literal(""), v.pipe(v.string(), v.regex(/^[1-9][0-9]{0,15}$/))]),
	"",
);

/** The id of the entry whose details are shown, or blank. */
const entry = v.optional(
	v.union([v.literal(""), v.pipe(v.string(), v.uuid())]),
	"",
);

/**
 * The audit viewer's query (the URL's search parameters, also the CSV export's): the filter, the
 * page position and the entry in the drawer. Blank fields mean no filter.
 */
export const AuditQuery = v.object({
	actor: v.optional(v.picklist(["", ...AUDIT_ACTOR_KINDS] as const), ""),
	action: text,
	target: text,
	from: day,
	to: day,
	before: position,
	entry,
});
export type AuditQuery = v.InferOutput<typeof AuditQuery>;

/** The verification form: it has no fields. */
export const VerifyAudit = v.object({});

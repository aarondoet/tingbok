/*
 * The kinds of actor an audit entry names. Shared by the database schema and the browser code of
 * the audit viewer, which therefore must not import the schema (it is server-only).
 */
export const AUDIT_ACTOR_KINDS = [
	"user",
	"token",
	"system",
	"plugin",
	"anonymous",
] as const;

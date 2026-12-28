/*
 * The datasets of core and of the built-in plugins that no policy can be given for, each with the reason the
 * page shows (ADR 0074). A dataset of theirs that can be purged gets a policy, so it needs no entry.
 * `decisions.integration.test.ts` fails for a dataset with neither: a new one needs a decision.
 */

/**
 * `configuration`: the instance's configuration, which does not age. `protocol`: the records follow their
 * protocol and go with it. `event`: they go with their calendar event. `account`: they follow their account. `log`: a
 * log with an age limit of its own.
 * `unsupported`: the plugin deletes none, as for any other dataset without a purge.
 */
export const EXEMPT_REASONS = [
	"configuration",
	"protocol",
	"event",
	"account",
	"log",
	"unsupported",
] as const;
export type ExemptReason = (typeof EXEMPT_REASONS)[number];

export const EXEMPT: Readonly<Record<string, ExemptReason>> = {
	"core/meeting-types": "configuration",
	"core/pdf-templates": "configuration",
	"core/instance-settings": "configuration",
	"core/plugin-settings": "configuration",
	"core/user-groups": "account",
	"core/sessions": "account",
	"core/audit-log": "log",
	"builtin:people/groups": "configuration",
	"builtin:meetings/meetings": "protocol",
	"builtin:meetings/approvals": "protocol",
	"builtin:todos/todos": "protocol",
	"builtin:todos/changes": "protocol",
	"builtin:motions/motions": "protocol",
	"builtin:attendance/attendance": "protocol",
	"builtin:mail/deliveries": "log",
	"builtin:calendar/accounts": "account",
	"builtin:calendar/invitations": "event",
	"builtin:printer/jobs": "unsupported",
};

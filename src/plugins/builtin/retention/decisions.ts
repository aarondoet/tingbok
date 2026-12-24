/*
 * The datasets of core and of the built-in plugins that no policy can be given for, each with the reason the
 * page shows (ADR 0074). A dataset of theirs that can be purged gets a policy, so it needs no entry.
 * `decisions.integration.test.ts` fails for a dataset with neither: a new one needs a decision.
 */

/**
 * `configuration`: the instance's configuration, which does not age. `protocol`: the records follow their
 * protocol and go with it.
 */
export type ExemptReason = "configuration" | "protocol";

export const EXEMPT: Readonly<Record<string, ExemptReason>> = {
	"core/meeting-types": "configuration",
	"core/pdf-templates": "configuration",
	"core/instance-settings": "configuration",
	"core/plugin-settings": "configuration",
	"builtin:people/groups": "configuration",
	"builtin:meetings/meetings": "protocol",
	"builtin:meetings/approvals": "protocol",
	"builtin:todos/todos": "protocol",
	"builtin:motions/motions": "protocol",
	"builtin:attendance/attendance": "protocol",
};

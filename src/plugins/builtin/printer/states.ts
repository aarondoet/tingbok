/** The states of a print job (see the comment of the table in `schema.ts`). */
export const PRINT_JOB_STATES = [
	"queued",
	"submitting",
	"submitted",
	"completed",
	"aborted",
	"canceled",
	"failed",
	"unknown",
] as const;

export type PrintJobState = (typeof PRINT_JOB_STATES)[number];

/** The states a job does not leave. */
export const FINAL_STATES: readonly PrintJobState[] = [
	"completed",
	"aborted",
	"canceled",
	"failed",
	"unknown",
];

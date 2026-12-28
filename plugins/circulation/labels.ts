/* The texts for the codes of the plugin. */
import type { DRAFT_PROBLEMS, KIND_PROBLEMS } from "./actions.ts";
import { m } from "./i18n.gen.js";
import type { Ended, Invalid, State } from "./types.ts";
import type { UploadProblem } from "./upload.ts";

const STATES: Record<State, () => string> = {
	draft: m.state_draft,
	open: m.state_open,
	accepted: m.state_accepted,
	declined: m.state_declined,
	invalid: m.state_invalid,
	withdrawn: m.state_withdrawn,
};
export const stateText = (state: State): string => STATES[state]();
const COLORS = {
	draft: "neutral",
	open: "primary",
	accepted: "success",
	declined: "danger",
	invalid: "warning",
	withdrawn: "neutral",
} as const satisfies Record<State, string>;
/** The colour only supports the text of a state. */
export const stateColor = (state: State) => COLORS[state];

const REASONS: Record<Invalid, () => string> = {
	participation: m.reason_participation,
	quorum: m.reason_quorum,
};
export const reasonText = (reason: Invalid): string => REASONS[reason]();
export const resultText = (state: Ended): string => STATES[state]();

const KIND_TEXTS: Record<(typeof KIND_PROBLEMS)[number], () => string> = {
	gone: m.kind_problem_gone,
	"too-many": m.kind_problem_too_many,
	group: m.kind_problem_group,
	category: m.kind_problem_category,
	"weighted-secret": m.kind_problem_weighted_secret,
	"record-type": m.kind_problem_record_type,
};
export const kindProblem = (problem: keyof typeof KIND_TEXTS): string =>
	KIND_TEXTS[problem]();

const DRAFT_TEXTS: Record<(typeof DRAFT_PROBLEMS)[number], () => string> = {
	gone: m.draft_problem_gone,
	title: m.draft_problem_title,
	kind: m.draft_problem_kind,
	deadline: m.draft_problem_deadline,
	approves: m.draft_problem_approves,
	"no-voters": m.draft_problem_no_voters,
	category: m.draft_problem_category,
	"weighted-secret": m.kind_problem_weighted_secret,
};
export const draftProblem = (problem: keyof typeof DRAFT_TEXTS): string =>
	DRAFT_TEXTS[problem]();

/** Votes as `for/against/abstain` in words. */
export function votesText(votes: string): string {
	const [yes, against, abstain] = votes.split("/").map(Number);
	return m.votes({ yes: yes!, against: against!, abstain: abstain! });
}

const UPLOADS: Record<UploadProblem, (of: { name: string }) => string> = {
	gone: m.draft_problem_gone,
	"too-many": m.file_problem_too_many,
	name: m.file_problem_name,
	size: m.file_problem_size,
	failed: m.file_problem_failed,
};
/** Why a file was not taken. */
export const uploadProblem = (problem: UploadProblem, name: string): string =>
	UPLOADS[problem]({ name });

/* The texts for the codes of the plugin. */
import type { TargetState } from "./actions.ts";
import { m } from "./i18n.gen.js";
import type { Outcome, SkipReason } from "./run.ts";
import type { ProblemReason } from "./source.ts";

const PROBLEMS: Record<ProblemReason, () => string> = {
	newer: m.problem_newer,
	damaged: m.problem_damaged,
	"too-long": m.problem_too_long,
	"front-matter": m.problem_front_matter,
	"second-instance": m.problem_second_instance,
};
export const problemText = (reason: ProblemReason): string =>
	PROBLEMS[reason]();

const TARGETS: Record<TargetState, () => string> = {
	planned: m.state_planned,
	"in-progress": m.state_in_progress,
	draft: m.state_draft,
};
export const stateText = (state: TargetState): string => TARGETS[state]();

const OUTCOMES: Record<Outcome["state"], () => string> = {
	waiting: m.outcome_waiting,
	done: m.outcome_done,
	failed: m.outcome_failed,
};
export const outcomeText = (state: Outcome["state"]): string =>
	OUTCOMES[state]();

const SKIPPED: Record<SkipReason, (input: { name: string }) => string> = {
	missing: m.skipped_missing,
	"too-large": m.skipped_too_large,
	refused: m.skipped_refused,
};
export const skippedText = (reason: SkipReason, name: string): string =>
	SKIPPED[reason]({ name });

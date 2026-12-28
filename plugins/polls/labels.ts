/* The texts for the codes of the plugin. */
import type {
	ANSWER_PROBLEMS,
	CREATE_PROBLEMS,
	DECIDE_PROBLEMS,
} from "./actions.ts";
import { m } from "./i18n.gen.js";
import { slotText } from "./slots.ts";
import type { Answer, Kind, PollOption, State } from "./types.ts";

const STATES: Record<State, () => string> = {
	open: m.state_open,
	ended: m.state_ended,
	decided: m.state_decided,
};
export const stateText = (state: State): string => STATES[state]();
const COLORS = {
	open: "primary",
	ended: "neutral",
	decided: "success",
} as const satisfies Record<State, string>;
/** The colour only supports the text of a state. */
export const stateColor = (state: State) => COLORS[state];

const ANSWER_TEXTS: Record<Answer, () => string> = {
	yes: m.answer_yes,
	maybe: m.answer_maybe,
	no: m.answer_no,
};
export const answerText = (answer: Answer): string => ANSWER_TEXTS[answer]();

/** An option in words: the text of an answer, or a date. */
export const optionText = (option: PollOption): string =>
	option.label ?? slotText(option);

const CREATE_TEXTS: Record<(typeof CREATE_PROBLEMS)[number], () => string> = {
	title: m.new_problem_title,
	"options-few": m.new_problem_options_few,
	"options-many": m.new_problem_options_many,
	slot: m.new_problem_slot,
	"slot-past": m.new_problem_slot_past,
	label: m.new_problem_label,
	twice: m.new_problem_twice,
	deadline: m.new_problem_deadline,
	nobody: m.new_problem_nobody,
	person: m.new_problem_person,
	"too-many-people": m.new_problem_too_many_people,
	"too-many-polls": m.new_problem_too_many_polls,
};
export const createProblem = (problem: keyof typeof CREATE_TEXTS): string =>
	CREATE_TEXTS[problem]();

const INCOMPLETE: Record<Kind, () => string> = {
	dates: m.problem_incomplete_dates,
	question: m.problem_incomplete_question,
};
export const incompleteText = (kind: Kind): string => INCOMPLETE[kind]();
const ANSWER_FAILURES: Record<
	Exclude<(typeof ANSWER_PROBLEMS)[number], "incomplete">,
	() => string
> = {
	gone: m.problem_gone,
	over: m.problem_over,
	name: m.problem_name,
	full: m.problem_full,
	"too-many": m.problem_too_many,
};
export const answerProblem = (
	problem: (typeof ANSWER_PROBLEMS)[number],
	kind: Kind,
): string =>
	problem === "incomplete" ? incompleteText(kind) : ANSWER_FAILURES[problem]();

const DECIDE_TEXTS: Record<(typeof DECIDE_PROBLEMS)[number], () => string> = {
	gone: m.decide_problem_gone,
	decided: m.decide_problem_decided,
	option: m.decide_problem_option,
	type: m.decide_problem_type,
	calendar: m.decide_problem_calendar,
};
export const decideProblem = (problem: keyof typeof DECIDE_TEXTS): string =>
	DECIDE_TEXTS[problem]();

/** Why an action was refused, in the words of the server when it gave any. */
export function failureText(error: unknown): string {
	const body = (
		error as { body?: { code?: unknown; message?: unknown } } | undefined
	)?.body;
	return body?.code === "action-refused" && typeof body.message === "string"
		? body.message
		: m.action_failed();
}

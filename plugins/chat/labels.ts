/* The texts for the codes of the plugin. */
import type { CHANNEL_PROBLEMS } from "./actions.ts";
import { m } from "./i18n.gen.js";
import type { ChatEvent, Kind, Occasion, State } from "./types.ts";

const KINDS: Record<Kind, () => string> = {
	slack: m.kind_slack,
	apprise: m.kind_apprise,
};
export const kindText = (kind: Kind): string => KINDS[kind]();

const OCCASIONS: Record<Occasion, () => string> = {
	published: m.occasion_published,
	approved: m.occasion_approved,
	"motion-decided": m.occasion_motion_decided,
	"todo-assigned": m.occasion_todo_assigned,
	rule: m.occasion_rule,
	test: m.occasion_test,
};
export const occasionText = (occasion: ChatEvent | Occasion): string =>
	OCCASIONS[occasion]();

const STATES: Record<State, () => string> = {
	queued: m.state_queued,
	sent: m.state_sent,
	failed: m.state_failed,
	refused: m.state_refused,
};
export const stateText = (state: State): string => STATES[state]();

export type ChannelProblem = (typeof CHANNEL_PROBLEMS)[number];

const PROBLEMS: Record<ChannelProblem, () => string> = {
	name: m.problem_name,
	"name-taken": m.problem_name_taken,
	address: m.problem_address,
	locale: m.problem_locale,
	gone: m.problem_gone,
	"too-many": m.problem_too_many,
};
export const problemText = (problem: ChannelProblem): string =>
	PROBLEMS[problem]();

const ERRORS: Record<string, () => string> = {
	unresolved: m.error_unresolved,
	"private-address": m.error_private,
	"not-https": m.error_https,
};

/** Why an attempt to send failed. */
export function errorText(code: string): string {
	const status = /^status-(\d+)$/.exec(code)?.[1];
	return status === undefined
		? (ERRORS[code] ?? m.error_unreachable)()
		: m.error_status({ status });
}

/** The name of a language in the language itself. */
export const languageName = (tag: string): string =>
	new Intl.DisplayNames([tag], { type: "language" }).of(tag)!;

/* How the options, the modes and the refusals read. */
import type { OpenProblem } from "./actions.ts";
import { m } from "./i18n.gen.js";
import type { Counts, Mode, Option } from "./model.ts";

type MessageOptions = { locale?: string; timeZone?: string };

const OPTION_NAMES = {
	for: m.option_for,
	against: m.option_against,
	abstain: m.option_abstain,
} as const;
export const optionLabel = (option: Option, options?: MessageOptions): string =>
	OPTION_NAMES[option]({}, options);

const MODE_NAMES = {
	counts: m.mode_counts,
	"roll-call": m.mode_roll_call,
	named: m.mode_named,
	secret: m.mode_secret,
} as const;
export const modeLabel = (mode: Mode): string => MODE_NAMES[mode]();

const MODE_HINTS = {
	counts: m.mode_counts_hint,
	"roll-call": m.mode_roll_call_hint,
	named: m.mode_named_hint,
	secret: m.mode_secret_hint,
} as const;
export const modeHint = (mode: Mode): string => MODE_HINTS[mode]();

const PROBLEMS: Record<OpenProblem, () => string> = {
	locked: m.problem_locked,
	gone: m.problem_gone,
	decided: m.problem_decided,
	"no-voters": m.problem_no_voters,
	"too-many-voters": m.problem_too_many_voters,
	"same-name": m.problem_same_name,
	weighted: m.problem_weighted,
	"too-many-proxies": m.problem_too_many_proxies,
	"already-open": m.problem_already_open,
};
export const problemText = (problem: OpenProblem): string =>
	PROBLEMS[problem]();

export const countsText = (counts: Counts): string =>
	m.counts_text({
		for: counts.for,
		against: counts.against,
		abstain: counts.abstain,
	});

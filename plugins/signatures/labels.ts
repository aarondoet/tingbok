/* The texts for the codes that the server answers with. */
import type { SETTINGS_PROBLEMS, SIGN_PROBLEMS } from "./actions.ts";
import { m } from "./i18n.gen.js";
import type { Level, State } from "./types.ts";

const SIGN = {
	gone: m.problem_gone,
	internal: m.problem_internal,
	approval: m.problem_approval,
	taken: m.problem_taken,
	"not-member": m.problem_not_member,
	twice: m.problem_twice,
	confirm: m.problem_confirm,
	file: m.problem_file,
} satisfies Record<(typeof SIGN_PROBLEMS)[number], unknown>;
export const signProblem = (code: keyof typeof SIGN): string => SIGN[code]();

const SETTINGS = {
	names: m.type_problem_names,
	group: m.type_problem_group,
} satisfies Record<(typeof SETTINGS_PROBLEMS)[number], unknown>;
export const settingsProblem = (code: keyof typeof SETTINGS): string =>
	SETTINGS[code]();

const STATE = {
	waiting: m.state_waiting,
	open: m.state_open,
	signed: m.state_signed,
} satisfies Record<State, unknown>;
export const stateText = (state: State): string => STATE[state]();

const LEVEL = { simple: m.level_simple } satisfies Record<Level, unknown>;
export const levelText = (level: Level): string => LEVEL[level]();

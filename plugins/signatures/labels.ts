/* The texts for the codes that the server answers with. */
import type { SETTINGS_PROBLEMS, SIGN_PROBLEMS } from "./actions.ts";
import { m } from "./i18n.gen.js";
import type { CertificateState, Level, State } from "./types.ts";

const SIGN = {
	gone: m.problem_gone,
	internal: m.problem_internal,
	approval: m.problem_approval,
	taken: m.problem_taken,
	"not-member": m.problem_not_member,
	twice: m.problem_twice,
	confirm: m.problem_confirm,
	file: m.problem_file,
	level: m.problem_level,
	setup: m.problem_setup,
	moved: m.problem_moved,
	service: m.problem_service,
	insecure: m.problem_insecure,
} satisfies Record<(typeof SIGN_PROBLEMS)[number] | "insecure", unknown>;
export const signProblem = (code: keyof typeof SIGN): string => SIGN[code]();

const SETTINGS = {
	names: m.type_problem_names,
	group: m.type_problem_group,
	level: m.type_problem_level,
} satisfies Record<(typeof SETTINGS_PROBLEMS)[number], unknown>;
export const settingsProblem = (code: keyof typeof SETTINGS): string =>
	SETTINGS[code]();

const STATE = {
	waiting: m.state_waiting,
	open: m.state_open,
	signed: m.state_signed,
} satisfies Record<State, unknown>;
export const stateText = (state: State): string => STATE[state]();

const LEVEL = {
	simple: m.level_simple,
	advanced: m.level_advanced,
} satisfies Record<Level, unknown>;
export const levelText = (level: Level): string => LEVEL[level]();

const LEVEL_NOTE = {
	simple: m.level_note,
	advanced: m.level_note_advanced,
} satisfies Record<Level, unknown>;
export const levelNote = (level: Level): string => LEVEL_NOTE[level]();

const CERTIFICATES = {
	missing: m.type_certificates_missing,
	broken: m.type_certificates_broken,
	expired: m.type_certificates_expired,
} satisfies Record<Exclude<CertificateState, "ready">, unknown>;
export const certificatesText = (state: keyof typeof CERTIFICATES): string =>
	CERTIFICATES[state]();

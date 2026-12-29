/* The texts for the codes of the plugin. */
import type { TARGET_PROBLEMS } from "./actions.ts";
import { m } from "./i18n.gen.js";
import type { Correction, Kind, Moment, State, Version } from "./types.ts";

const KINDS: Record<Kind, () => string> = {
	webdav: m.kind_webdav,
	paperless: m.kind_paperless,
};
export const kindText = (kind: Kind): string => KINDS[kind]();

const VERSIONS: Record<Version, () => string> = {
	public: m.version_public,
	complete: m.version_complete,
};
export const versionText = (version: Version): string => VERSIONS[version]();

const CORRECTIONS: Record<Correction, () => string> = {
	keep: m.correction_keep,
	replace: m.correction_replace,
};
export const correctionText = (correction: Correction): string =>
	CORRECTIONS[correction]();

const MOMENTS: Record<Moment, () => string> = {
	published: m.moment_published,
	approved: m.moment_approved,
	signed: m.moment_signed,
};
export const momentText = (moment: Moment): string => MOMENTS[moment]();

const STATES: Record<State, () => string> = {
	queued: m.state_queued,
	sent: m.state_sent,
	failed: m.state_failed,
};
export const stateText = (state: State): string => STATES[state]();

export type TargetProblem = (typeof TARGET_PROBLEMS)[number];
const PROBLEMS: Record<TargetProblem, () => string> = {
	name: m.problem_name,
	"name-taken": m.problem_name_taken,
	address: m.problem_address,
	secret: m.problem_secret,
	pattern: m.problem_pattern,
	gone: m.problem_gone,
	"too-many": m.problem_too_many,
};
export const problemText = (problem: TargetProblem): string =>
	PROBLEMS[problem]();

const ERRORS: Record<string, () => string> = {
	unresolved: m.error_unresolved,
	"private-address": m.error_private,
	"not-https": m.error_https,
	"status-401": m.error_login,
	"status-403": m.error_login,
	"status-404": m.error_missing,
	"status-507": m.error_full,
	"names-taken": m.error_names,
	"not-webdav": m.error_not_webdav,
	"not-paperless": m.error_not_paperless,
	rejected: m.error_rejected,
	processing: m.error_processing,
	gone: m.problem_gone,
};

/** Why a service did not take a file. */
export function errorText(code: string): string {
	const status = /^status-(\d+)$/.exec(code)?.[1];
	const known = ERRORS[code];
	if (known !== undefined) return known();
	return status === undefined
		? m.error_unreachable()
		: m.error_status({ status });
}

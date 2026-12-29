/* The texts for the codes of the plugin. */
import type { SERVICE_PROBLEMS, UseProblem } from "./actions.ts";
import { m } from "./i18n.gen.js";
import type { Source } from "./types.ts";

export type ServiceProblem = (typeof SERVICE_PROBLEMS)[number];
const SERVICES: Record<ServiceProblem, () => string> = {
	name: m.problem_name,
	"name-taken": m.problem_name_taken,
	address: m.problem_address,
	secret: m.problem_secret,
	model: m.problem_model,
	gone: m.problem_gone,
	"too-many": m.problem_too_many,
};
export const problemText = (problem: ServiceProblem): string =>
	SERVICES[problem]();

const USES: Record<UseProblem, () => string> = {
	"not-allowed": m.use_not_allowed,
	notice: m.use_notice,
	published: m.use_published,
	limit: m.use_limit,
	"too-many": m.use_too_many,
	item: m.use_item,
	empty: m.use_empty,
};
export const useText = (problem: UseProblem): string => USES[problem]();

const SOURCE_TEXTS: Record<Source, () => string> = {
	transcript: m.source_transcript,
	notes: m.source_notes,
};
export const sourceText = (source: Source): string => SOURCE_TEXTS[source]();

const ERRORS: Record<string, () => string> = {
	unresolved: m.error_unresolved,
	"private-address": m.error_private,
	"not-https": m.error_https,
	"status-401": m.error_login,
	"status-403": m.error_login,
	"status-402": m.error_credit,
	"status-429": m.error_busy,
	"status-404": m.error_missing,
	"not-understood": m.error_not_understood,
	"empty-answer": m.error_empty,
	"not-allowed": m.use_not_allowed,
	gone: m.error_gone,
	unreachable: m.error_unreachable,
};
/** A whole sentence for a code of `refusal.ts`. */
export function errorText(code: string): string {
	const known = ERRORS[code];
	return known === undefined
		? m.error_status({ status: code.replace("status-", "") })
		: known();
}

/*
 * The IDs the lint checks a protocol's items against, asked through the hooks engine. The
 * `lint.occurrences` point is a collect point: each plugin with an ID namespace answers for its own. The
 * adapter takes the engine's `run`, so the syntax layer (pure and isomorphic) does not import it.
 */
import type { LintOccurrences } from "@tingbok/plugin-sdk";
import type { LintContext } from "#lib/syntax/lint.ts";

/** Who reads the diagnostics: an earlier status or body is given only to who may read it. */
export type LintReader = {
	kind: "user" | "token" | "system" | "anonymous";
	id?: string;
};

/** The engine's `run`, for the occurrences point. */
export type RunOccurrencesHook = (
	point: "lint.occurrences",
	payload: { protocolId: string; actor: LintReader },
) => Promise<unknown>;

/** The part of the lint context the providers fill. */
export type LintItems = Pick<
	LintContext,
	"earlierOccurrences" | "knownNamespaces" | "motions" | "sameDate"
>;

/** Every provider's namespace and occurrences. */
export async function lintOccurrencesFrom(
	run: RunOccurrencesHook,
	protocolId: string,
	actor: LintReader,
): Promise<LintItems> {
	const answers = (await run("lint.occurrences", {
		protocolId,
		actor,
	})) as LintOccurrences[];
	const motions = answers.find((answer) => answer.motions)?.motions;
	return {
		...(motions === undefined ? {} : { motions }),
		knownNamespaces: answers.map((answer) => answer.namespace),
		earlierOccurrences: answers.flatMap((answer) => answer.occurrences),
	};
}

/*
 * What the plugins know for the lint of a protocol, asked through the hooks engine: the IDs its items are
 * checked against, and the data of lint rules, by plugin. The `lint.occurrences` point is a collect point: each
 * plugin answers for itself. The adapter takes the engine's `answers`, so the syntax layer (pure and
 * isomorphic) does not import it.
 */
import type { LintData, LintOccurrences } from "@tingbok/plugin-sdk";
import type { LintContext } from "#lib/syntax/lint.ts";
import { logger } from "../server/log.ts";

/** Who reads the diagnostics: an earlier status or body is given only to who may read it. */
export type LintReader = {
	kind: "user" | "token" | "system" | "anonymous";
	id?: string;
};

/** The engine's `answers`, for the occurrences point. */
export type OccurrenceAnswers = (
	point: "lint.occurrences",
	payload: { protocolId: string; actor: LintReader },
) => Promise<{ owner: string; value: unknown }[]>;

/** The part of the lint context the providers fill. */
export type LintItems = Pick<
	LintContext,
	"earlierOccurrences" | "knownNamespaces" | "data" | "sameDate"
>;

/**
 * A plugin's data as JSON, so that the editor and the server lint with the same values. Data that is not JSON
 * is left out, as is a failed answer: one plugin's mistake does not keep the page from opening.
 */
function jsonOf(plugin: string, data: unknown): unknown {
	try {
		return JSON.parse(JSON.stringify(data));
	} catch (error) {
		logger.error(
			{ err: error, plugin },
			"The lint data of a plugin is not JSON; it is left out",
		);
		return undefined;
	}
}

/** Every provider's namespace, occurrences and data. */
export async function lintOccurrencesFrom(
	answers: OccurrenceAnswers,
	protocolId: string,
	actor: LintReader,
): Promise<LintItems> {
	const given = (await answers("lint.occurrences", {
		protocolId,
		actor,
	})) as { owner: string; value: LintOccurrences }[];
	const data: Record<string, unknown> = {};
	for (const { owner, value } of given) {
		if (value.data === undefined) continue;
		const plain = jsonOf(owner, value.data);
		if (plain !== undefined) data[owner] = plain;
	}
	return {
		data: data as LintData,
		knownNamespaces: given.flatMap(({ value }) => value.namespace ?? []),
		earlierOccurrences: given.flatMap(({ value }) => value.occurrences ?? []),
	};
}

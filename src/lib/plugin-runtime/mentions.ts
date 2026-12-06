/*
 * The mention providers of the document format, asked through the hooks engine. The
 * adapters take the engine's `run`, so the syntax layer (pure and isomorphic) does not import it.
 * `mention.resolve` and `mention.suggest` are collect points: each handler's claims come back as
 * a list, and the adapters keep the tiers and the ranking of the syntax layer.
 */
import type { MentionClaim, MentionContext } from "@tingbok/plugin-sdk";
import { type MentionResolver, rankMentionClaims } from "#lib/syntax/inline.ts";

/** The engine's `run`, for the two mention points. */
export type RunMentionHook = (
	point: "mention.resolve" | "mention.suggest",
	payload: Record<string, unknown>,
) => Promise<unknown>;

/** The resolver of the mention pass: every provider's claims on the name, in the given context. */
export function mentionResolverFrom(run: RunMentionHook): MentionResolver {
	return async (name, context) =>
		(await run("mention.resolve", { ...context, name })) as MentionClaim[];
}

/** The autocomplete candidates for a query: every provider's claims, tiered and ranked. */
export function mentionSuggesterFrom(
	run: RunMentionHook,
): (query: string, context: MentionContext) => Promise<MentionClaim[]> {
	return async (query, context) => {
		const lists = (await run("mention.suggest", {
			...context,
			query,
		})) as MentionClaim[][];
		return rankMentionClaims(lists.flat());
	};
}

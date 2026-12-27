/*
 * The answers of the plugins' availability predicates for one signed-in actor (`ctx.availability`). The
 * root layout sends them to the browser with every page, where the navigation reads them. A predicate
 * that throws counts as unavailable (fail closed), and the failure is logged without the actor.
 */
import { logger } from "../server/log.ts";
import type { Actor } from "../server/permissions/types.ts";
import { acting } from "./acting.ts";
import { registrations } from "./instance.ts";

/** The answers of the active plugins' predicates for `actor`, keyed `<plugin>/<name>`. */
export async function availabilityAnswers(
	actor: Actor,
): Promise<Record<string, boolean>> {
	const answers: Record<string, boolean> = {};
	for (const { key, predicate } of registrations.availabilityPredicates()) {
		answers[key] = await answerOf(key, () =>
			acting.run(actor, () => predicate(actor)),
		);
	}
	return answers;
}

async function answerOf(
	key: string,
	ask: () => boolean | Promise<boolean>,
): Promise<boolean> {
	try {
		return (await ask()) === true;
	} catch {
		logger.warn(
			{ key },
			"An availability predicate failed; it counts as unavailable",
		);
		return false;
	}
}

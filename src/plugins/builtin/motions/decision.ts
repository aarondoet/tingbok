/*
 * What other plugins read about a motion's decision (`builtin:meetings` follows an approval motion): the status
 * its published public occurrences add up to, and the protocol where that status was written. Internal occurrences
 * and those of unpublished protocols are left out, so nothing decided inside an internal part or a draft reaches a
 * public reader through another plugin.
 */
import type { PluginDb } from "@tingbok/plugin-sdk";
import { and, asc, eq, gte } from "drizzle-orm";
import { motion } from "./schema.ts";
import { load } from "./service.ts";
import type { MotionDecision } from "./types.ts";
import type { StoredOccurrence } from "./view.ts";

/**
 * The decision of sorted occurrences: the last published public occurrence that changed the status. An occurrence
 * that repeats the status does not move the decision.
 */
export function publicDecisionOf(
	occurrences: readonly (StoredOccurrence & { draft: boolean })[],
): MotionDecision {
	let decision: MotionDecision = {};
	for (const occurrence of occurrences) {
		if (occurrence.access !== "public" || occurrence.draft) continue;
		const status = occurrence.values.status;
		if (status === undefined || status === decision.status) continue;
		decision = {
			status,
			protocolId: occurrence.protocolId,
			date: occurrence.startsAt.slice(0, 10),
		};
	}
	return decision;
}

/** The decision of a motion, or `undefined` when no motion has this ID. */
export async function decisionOf(
	db: PluginDb,
	motionId: string,
): Promise<MotionDecision | undefined> {
	const stored = (await load(db, [motionId])).get(motionId);
	return stored === undefined
		? undefined
		: publicDecisionOf(stored.occurrences);
}

/** A motion as a picker lists it: no text, since a list of motions is not a read of their protocols. */
export interface MotionChoice {
	motionId: string;
	/** The date of its first occurrence, `YYYY-MM-DD`. */
	createdOn: string;
}

/** The most motions one list returns. */
export const MOTION_CHOICES_MAX = 200;

/** The motions a meeting type raised on or after a date, oldest first. */
export async function motionsOfType(
	db: PluginDb,
	{ typeId, from }: { typeId: string; from: string },
): Promise<MotionChoice[]> {
	const rows = await db
		.select({ motionId: motion.id, createdOn: motion.createdOn })
		.from(motion)
		.where(and(eq(motion.typeId, typeId), gte(motion.createdOn, from)))
		.orderBy(asc(motion.createdOn), asc(motion.id))
		.limit(MOTION_CHOICES_MAX);
	return rows;
}

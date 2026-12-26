/*
 * What the todos section of the meeting type form holds: for each reminder setting either the type's own value or
 * nothing, which stands for the instance's. Days are typed as a list ("7, 1, 0").
 */
import * as v from "valibot";
import { dayList, interval } from "./manifest.ts";

/** The type's own values; an absent one is the instance's, and `null` repeats no overdue reminder. */
export const ownReminders = v.object({
	enabled: v.optional(v.boolean()),
	offsetsDays: v.optional(dayList),
	afterCreatedDays: v.optional(dayList),
	overdueRepeatDays: v.optional(v.nullable(interval)),
});

/** A typed list of days, each once; empty for no days, undefined when something is not a day. */
export function daysOf(text: string): number[] | undefined {
	const parts = text.trim() === "" ? [] : text.split(/[,;\s]+/).filter(Boolean);
	if (!parts.every((part) => /^\d+$/.test(part))) return undefined;
	const days = [...new Set(parts.map(Number))];
	return v.is(dayList, days) ? days : undefined;
}

/** A typed number of days between repeats, undefined when it is none. */
export function intervalOf(text: string): number | undefined {
	const days = /^\d+$/.test(text.trim()) ? Number(text) : undefined;
	return v.is(interval, days) ? days : undefined;
}

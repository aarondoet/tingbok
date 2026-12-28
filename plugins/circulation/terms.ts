/*
 * The kinds of resolutions of a meeting type: who votes, how, and what a resolution needs to be accepted. A resolution
 * keeps the terms it was started with, so a later change of its kind or of a vote category does not reach it.
 */
import type { VoteRule } from "@tingbok/plugin-sdk/builtin/motions";
import * as v from "valibot";
import { DAYS_MAX, MODES, NAME_MAX } from "./types.ts";

const id = v.pipe(v.string(), v.minLength(1), v.maxLength(64));
const line = v.pipe(
	v.string(),
	v.trim(),
	v.minLength(1),
	v.maxLength(NAME_MAX),
	v.regex(/^[^\n\r]*$/),
);
const whole = (min: number, max: number) =>
	v.pipe(v.number(), v.integer(), v.minValue(min), v.maxValue(max));

export const kindEntries = {
	name: line,
	/** The people group that votes. */
	groupId: id,
	/** The key of a vote category of `builtin:motions`. */
	category: v.pipe(v.string(), v.minLength(1), v.maxLength(40)),
	/** The least share of the voters that has to vote, in percent. */
	participation: whole(0, 100),
	/** Every vote has to be a yes. */
	unanimous: v.boolean(),
	mode: v.picklist(MODES),
	/** People may change their vote until the deadline. Only by name. */
	changeable: v.boolean(),
	/** People without an account get a personal link to vote. */
	links: v.boolean(),
	/** The minutes say who voted how. Only by name. */
	names: v.boolean(),
	/** How many days a vote runs, as the suggestion for its deadline. */
	days: whole(1, DAYS_MAX),
	/** How many days before the deadline a reminder goes out; 0 for none. */
	remindDays: whole(0, DAYS_MAX),
	/** The meeting type whose next protocol records the resolutions, and the agenda item they go under. */
	recordTypeId: id,
	heading: line,
};

export const kindSchema = v.object(kindEntries);
export type KindTerms = v.InferOutput<typeof kindSchema>;

/** The terms of a resolution that was started, with the rule its vote category had then. */
export interface Terms extends KindTerms {
	categoryLabel: string;
	rule: VoteRule;
	weighted: boolean;
}

/** The terms as they hold: a secret vote is final, and nobody can say who voted how. */
export const settled = (terms: KindTerms): KindTerms =>
	terms.mode === "secret"
		? { ...terms, changeable: false, names: false }
		: terms;

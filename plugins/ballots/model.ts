/* The rules of a ballot that need no database: its modes, its counts and what is written into the protocol. Pure. */
import { Temporal } from "@tingbok/plugin-sdk/time";

/** The options of a vote, in the order of the compact votes of a motion (`for/against/abstain`). */
export const OPTIONS = ["for", "against", "abstain"] as const;
export type Option = (typeof OPTIONS)[number];

/**
 * How a ballot is held. `counts`: the votes are counted in the room and typed in. `roll-call`: the minute taker
 * enters what each voter says. `named` and `secret`: people vote on their own devices.
 */
export const MODES = ["counts", "roll-call", "named", "secret"] as const;
export type Mode = (typeof MODES)[number];

/** The modes that say who voted for what. */
export const isNamed = (mode: Mode) => mode === "roll-call" || mode === "named";

/** The most votes a count can hold (as the votes of a motion). */
export const COUNT_MAX = 999_999;

/** The names an option of a motion's votes can list. */
export const NAMES_MAX = 200;

export type Counts = Record<Option, number>;

export const noVotes = (): Counts => ({ for: 0, against: 0, abstain: 0 });

/** Counts as somebody types them: an empty field is no vote. Undefined when one is no count. */
export function countsFrom(
	typed: Readonly<Record<Option, string>>,
): Counts | undefined {
	const counts = noVotes();
	for (const option of OPTIONS) {
		const text = typed[option].trim();
		if (!/^\d{0,6}$/.test(text)) return undefined;
		counts[option] = Number(text);
	}
	return counts;
}

export const nothingTyped = (): Record<Option, string> => ({
	for: "",
	against: "",
	abstain: "",
});

export const totalOf = (counts: Counts) =>
	counts.for + counts.against + counts.abstain;

export const compactOf = (counts: Counts) =>
	OPTIONS.map((option) => counts[option]).join("/");

/** The counts of two parts of one vote. */
export const plus = (a: Counts, b: Counts): Counts => ({
	for: a.for + b.for,
	against: a.against + b.against,
	abstain: a.abstain + b.abstain,
});

/** Adds up the named votes, each with what its voter stands for. */
export function sumOf(
	votes: readonly { option: Option; heads: number; weight: number }[],
): { heads: Counts; weights: Counts } {
	const heads = noVotes();
	const weights = noVotes();
	for (const vote of votes) {
		heads[vote.option] += vote.heads;
		weights[vote.option] += vote.weight;
	}
	return { heads, weights };
}

/** The named votes as a motion lists them. */
export function namesOf(
	votes: readonly { option: Option; name: string }[],
): Record<Option, string[]> {
	const names: Record<Option, string[]> = { for: [], against: [], abstain: [] };
	for (const vote of votes) names[vote.option].push(vote.name);
	return names;
}

/** Whether every voter can be told apart by the name a motion would list. */
export const areDistinct = (names: readonly string[]) =>
	new Set(names.map((name) => name.toLowerCase())).size === names.length;

/**
 * The time of a vote that is taken now: the wall-clock time (`HH:mm`) in the zone of the meeting on its day.
 * Undefined on any other day, when the attendance of the whole meeting counts.
 */
export function voteTimeOf(
	date: Temporal.PlainDate | Temporal.PlainDateTime | string,
	now: Temporal.Instant,
	timeZone: string,
): string | undefined {
	const here = now.toZonedDateTimeISO(timeZone);
	const day = Temporal.PlainDate.from(date.toString().slice(0, 10));
	return here.toPlainDate().equals(day)
		? here.toPlainTime().toString({ smallestUnit: "minute" })
		: undefined;
}

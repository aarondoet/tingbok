/* The rules of a ballot that need no database: its modes, its counts and what is written into the protocol. Pure. */
import { Temporal } from "@tingbok/plugin-sdk/time";

/**
 * The options of a vote on a motion, in the order of its compact votes (`for/against/abstain`). Another plugin may
 * give its ballots options of their own (`BallotOption`).
 */
export const OPTIONS = ["for", "against", "abstain"] as const;
export type Option = (typeof OPTIONS)[number];

/** An option of a ballot on a subject of another plugin. */
export interface BallotOption {
	/** What a vote names: letters, digits, `-` and `_`, at most 64, beginning with a letter or digit. */
	id: string;
	/** What the voters read. */
	label: string;
}

/** The most options a ballot can have. */
export const OPTIONS_MAX = 100;
const OPTION_ID = /^[A-Za-z0-9][\w-]{0,63}$/;

/** Checks the options another plugin gives: at least two, each with a label and an id of its own. */
export function checkOptions(options: readonly BallotOption[]): void {
	if (options.length < 2 || options.length > OPTIONS_MAX) {
		throw new RangeError(`A ballot has 2 to ${OPTIONS_MAX} options`);
	}
	for (const { id, label } of options) {
		if (!OPTION_ID.test(id)) {
			throw new RangeError(
				`The id of an option is letters, digits, - and _, beginning with a letter or digit: ${id}`,
			);
		}
		if (label.trim() === "") {
			throw new RangeError(`The option ${id} has no label`);
		}
	}
	if (new Set(options.map(({ id }) => id)).size < options.length) {
		throw new RangeError("Two options of a ballot have the same id");
	}
}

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

/** The votes on a motion. */
export type Counts = Record<Option, number>;

/** The votes of any ballot, by the id of the option: every option is in it. */
export type Votes = Record<string, number>;

export const noVotesOn = (options: readonly string[]): Votes =>
	Object.fromEntries(options.map((option) => [option, 0]));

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

export const totalOf = (votes: Votes) =>
	Object.values(votes).reduce((sum, count) => sum + count, 0);

export const compactOf = (votes: Votes) =>
	OPTIONS.map((option) => votes[option]).join("/");

/** The counts that `compactOf` wrote. */
export const countsOfCompact = (compact: string): Counts => {
	const [yes, no, abstain] = compact.split("/").map(Number);
	return { for: yes!, against: no!, abstain: abstain! };
};

/** The votes of two parts of one vote. */
export const plus = (a: Votes, b: Votes): Votes =>
	Object.fromEntries(
		Object.entries(a).map(([option, count]) => [
			option,
			count + (b[option] ?? 0),
		]),
	);

/** Adds up the named votes, each with what its voter stands for. */
export function sumOf(
	options: readonly string[],
	votes: readonly { option: string; heads: number; weight: number }[],
): { heads: Votes; weights: Votes } {
	const heads = noVotesOn(options);
	const weights = noVotesOn(options);
	for (const { option, ...vote } of votes) {
		heads[option] = heads[option]! + vote.heads;
		weights[option] = weights[option]! + vote.weight;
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

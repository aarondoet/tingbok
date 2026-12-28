/* What a valid poll and valid answers are, and how answers are counted. Pure. */
import { Temporal } from "@tingbok/plugin-sdk/time";
import { instantOf, wallTime } from "./times.ts";
import {
	type Answers,
	type Kind,
	LABEL_MAX,
	OPTIONS_MAX,
	type PollOption,
} from "./types.ts";

export type OptionInput = Omit<PollOption, "id">;
export type OptionProblem =
	"options-few" | "options-many" | "slot" | "slot-past" | "label" | "twice";

/** The options of a new poll as they are stored: dates in their order in time, answers in the order they were given. */
export function optionsOf(
	kind: Kind,
	given: readonly OptionInput[],
	{ now, timeZone }: { now: Temporal.Instant; timeZone: string },
): { options: PollOption[] } | { problem: OptionProblem } {
	if (given.length < 2) return { problem: "options-few" };
	if (given.length > OPTIONS_MAX) return { problem: "options-many" };
	const found: OptionInput[] = [];
	for (const { label = "", start = "", end } of given) {
		if (kind === "question") {
			const text = label.trim();
			if (text === "" || text.length > LABEL_MAX) return { problem: "label" };
			found.push({ label: text });
			continue;
		}
		const from = wallTime(start);
		if (from === undefined) return { problem: "slot" };
		if (end !== undefined) {
			const until = wallTime(end);
			if (
				until === undefined ||
				Temporal.PlainDateTime.compare(until, from) <= 0
			) {
				return { problem: "slot" };
			}
		}
		if (Temporal.Instant.compare(instantOf(start, timeZone), now) <= 0) {
			return { problem: "slot-past" };
		}
		found.push({ start, ...(end === undefined ? {} : { end }) });
	}
	if (
		new Set(found.map((option) => JSON.stringify(option))).size < found.length
	)
		return { problem: "twice" };
	if (kind === "dates") {
		const textOf = ({ start, end = "" }: OptionInput) => `${start} ${end}`;
		found.sort((a, b) => (textOf(a) < textOf(b) ? -1 : 1));
	}
	return {
		options: found.map((option, index) => ({ id: `o${index + 1}`, ...option })),
	};
}

/** The answers as they are stored; undefined when something is missing or not allowed. */
export function answersOf(
	{
		kind,
		options,
		multiple,
	}: { kind: Kind; options: readonly PollOption[]; multiple: boolean },
	given: Answers,
): Answers | undefined {
	const ids = new Set(options.map(({ id }) => id));
	const entries = Object.entries(given);
	if (entries.some(([id]) => !ids.has(id))) return undefined;
	if (kind === "dates") return entries.length === ids.size ? given : undefined;
	const chosen = entries.filter(([, answer]) => answer === "yes");
	if (chosen.length === 0 || (chosen.length > 1 && !multiple)) return undefined;
	return Object.fromEntries(chosen);
}

/** How often each option got a yes and a maybe. */
export function tally(
	options: readonly PollOption[],
	all: readonly Answers[],
): Record<string, { yes: number; maybe: number }> {
	const count = (id: string, answer: "yes" | "maybe") =>
		all.filter((answers) => answers[id] === answer).length;
	return Object.fromEntries(
		options.map(({ id }) => [
			id,
			{ yes: count(id, "yes"), maybe: count(id, "maybe") },
		]),
	);
}

/** The dates most people can make: those with the most answers that are not no, and of these the most yes. */
export function best(
	counts: Record<string, { yes: number; maybe: number }>,
): string[] {
	const scoreOf = ({ yes, maybe }: { yes: number; maybe: number }) =>
		(yes + maybe) * 1000 + yes;
	const top = Math.max(...Object.values(counts).map(scoreOf));
	return top === 0
		? []
		: Object.keys(counts).filter((id) => scoreOf(counts[id]!) === top);
}

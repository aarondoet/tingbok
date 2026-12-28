/*
 * Events that repeat: which dates a series has, what each of them says, and what changing one date, a date and all
 * following ones, or the whole series makes of it. Everything here works on the stored form (`payload.ts`), whose
 * wall-clock values keep their time of day across a change of the clocks.
 *
 * A series is its first date with a rule and a list of exceptions. An exception is named by the start the rule gives,
 * however the date is moved, so the name of a date never changes while the rule stays.
 */
import {
	firstOccurrences,
	formatRule,
	nextOccurrences,
	occurrencesBetween,
	parseRecurrence,
	parseRule,
	type Recurrence,
	type RuleParts,
} from "@tingbok/plugin-sdk/recurrence";
import { Temporal } from "@tingbok/plugin-sdk/time";
import {
	stableStringify,
	type StoredDetails,
	type StoredException,
	type StoredPayload,
	without,
} from "./payload.ts";
import { instantOf, wallClockOf } from "./values.ts";

/** The most dates a series with a number of dates has. */
const MAX_COUNT = 2000;
/** The most dates of a series that differ from the others. */
const MAX_EXCEPTIONS = 1000;
/** The longest a series that ends may run. */
const MAX_YEARS = 100;

/** One date of an event: its name in the series (absent for an event that does not repeat) and what it says. */
export interface EventDate {
	at?: string;
	event: StoredDetails;
}

const dayOf = (text: string) => Temporal.PlainDate.from(text.slice(0, 10));

/** The rule of a series on the wall-clock values the library runs on: a whole day is its midnight. */
const ruleOf = (
	{ start, allDay }: Pick<StoredDetails, "start" | "allDay">,
	rule: string,
): Recurrence =>
	parseRecurrence({ rrule: rule, dtstart: allDay ? `${start}T00:00` : start });

/** An occurrence as the stored start of a date. */
const startText = (value: Temporal.PlainDateTime, allDay: boolean) =>
	allDay ? value.toPlainDate().toString() : value.toString();

/** The same event at another start, with the same length. */
export function movedTo(details: StoredDetails, start: string): StoredDetails {
	if (details.end === undefined) return { ...details, start };
	const from = wallClockOf(details.start);
	const length =
		from instanceof Temporal.PlainDate
			? from.until(details.end)
			: from.until(details.end, { largestUnit: "hour" });
	return {
		...details,
		start,
		end: wallClockOf(start).add(length).toString(),
	};
}

/** What the dates of a series say that are no exception. */
const plain = (payload: StoredPayload): StoredDetails =>
	without(payload, "recurrence");

/** What a date of a series says by its rule. */
const byRule = (payload: StoredPayload, at: string): StoredDetails =>
	movedTo(plain(payload), at);

/**
 * The stored form of a series. It starts at the first date its rule gives; exceptions for other times and those that
 * say the same as the rule are dropped. Throws a `RangeError` for a rule that gives no date or runs too long, and a
 * `RecurrenceError` for one that is not understood.
 */
export function seriesOf(
	details: StoredDetails,
	{
		rule,
		exceptions,
	}: { rule: string; exceptions: readonly StoredException[] },
): StoredPayload {
	const parts = parseRule(rule);
	if (parts.count !== null && parts.count > MAX_COUNT) {
		throw new RangeError(`A series has at most ${MAX_COUNT} dates`);
	}
	if (exceptions.length > MAX_EXCEPTIONS) {
		throw new RangeError(
			`At most ${MAX_EXCEPTIONS} dates of a series differ from the others`,
		);
	}
	const latest = dayOf(details.start).add({ years: MAX_YEARS });
	if (
		parts.until !== null &&
		Temporal.PlainDate.compare(parts.until, latest) > 0
	) {
		throw new RangeError(`A series ends within ${MAX_YEARS} years`);
	}
	const text = formatRule(parts);
	const { allDay } = details;
	const [first] = firstOccurrences(ruleOf(details, text), 1);
	if (first === undefined) throw new RangeError("A rule that gives no date");
	const payload: StoredPayload = {
		...movedTo(details, startText(first, allDay)),
		recurrence: { rule: text, exceptions: [] },
	};

	const named = new Map(exceptions.map((item) => [item.at, item]));
	const days = [...named.keys()].sort();
	if (days.length === 0) return payload;
	const last = dayOf(days.at(-1)!);
	const dates = new Set(
		occurrencesBetween(
			ruleOf(payload, text),
			dayOf(days[0]!),
			Temporal.PlainDate.compare(last, latest) > 0 ? latest : last,
		).map((value) => startText(value, allDay)),
	);
	for (const at of days) {
		if (!dates.has(at)) continue;
		const { event } = named.get(at)!;
		if (event !== undefined && event.allDay !== allDay) {
			throw new RangeError("The dates of a series are all days or all times");
		}
		if (
			event !== undefined &&
			stableStringify(event) === stableStringify(byRule(payload, at))
		) {
			continue;
		}
		payload.recurrence!.exceptions.push({
			at,
			...(event === undefined ? {} : { event }),
		});
	}
	return payload;
}

/** When an event is over: the end of its last day, or its end (without one, its start). */
export function endOf(
	details: Pick<StoredDetails, "start" | "end">,
	zone: string,
): Temporal.Instant {
	const last = wallClockOf(details.end ?? details.start);
	return last instanceof Temporal.PlainDate
		? instantOf(last.add({ days: 1 }).toPlainDateTime(), zone)
		: instantOf(last, zone);
}

/** The days an event reaches beyond the one it starts on. */
const reach = ({ start, end }: StoredDetails) =>
	end === undefined ? 0 : dayOf(start).until(dayOf(end)).days;

/** The next dates of an event that are not over, the soonest first, without those that are left out or cancelled. */
export function upcomingDates(
	payload: StoredPayload,
	zone: string,
	now: Temporal.Instant,
	limit: number,
): EventDate[] {
	const ahead = ({ event }: EventDate) =>
		Temporal.Instant.compare(endOf(event, zone), now) > 0;
	const { recurrence } = payload;
	if (recurrence === undefined) return [{ event: payload }].filter(ahead);
	const { rule, exceptions } = recurrence;
	const named = new Set(exceptions.map(({ at }) => at));
	const days = reach(payload);
	const regular = nextOccurrences(
		ruleOf(payload, rule),
		now
			.toZonedDateTimeISO(zone)
			.toPlainDate()
			.subtract({ days: days + 1 }),
		// Some of these may be over already, or be exceptions.
		limit + named.size + days + 2,
	)
		.map((value) => startText(value, payload.allDay))
		.filter((at) => !named.has(at))
		.map((at): EventDate => ({ at, event: byRule(payload, at) }));
	const changed = exceptions.flatMap(({ at, event }): EventDate[] =>
		event === undefined || event.status === "cancelled" ? [] : [{ at, event }],
	);
	return [...regular, ...changed]
		.filter(ahead)
		.sort((a, b) => a.event.start.localeCompare(b.event.start))
		.slice(0, limit);
}

/** Every date the rule of a series that ends gives, exceptions included. */
function allDates(payload: StoredPayload, parts: RuleParts): string[] {
	const recurrence = ruleOf(payload, payload.recurrence!.rule);
	const values =
		parts.until === null
			? firstOccurrences(recurrence, parts.count!)
			: occurrencesBetween(recurrence, dayOf(payload.start), parts.until);
	return values.map((value) => startText(value, payload.allDay));
}

/** When the last date of an event is over, also one that was left out; undefined for a series that never ends. */
export function lastEndOf(
	payload: StoredPayload,
	zone: string,
): Temporal.Instant | undefined {
	const { recurrence } = payload;
	if (recurrence === undefined) return endOf(payload, zone);
	const parts = parseRule(recurrence.rule);
	if (parts.until === null && parts.count === null) return undefined;
	// A series has at least its first date.
	const last = byRule(payload, allDates(payload, parts).at(-1)!);
	return recurrence.exceptions
		.flatMap(({ event }) => event ?? [])
		.map((event) => endOf(event, zone))
		.reduce(
			(latest, end) =>
				Temporal.Instant.compare(end, latest) > 0 ? end : latest,
			endOf(last, zone),
		);
}

/** Whether an event starts on this day or later, or is a series that is not over by then. */
export function reaches(payload: StoredPayload, day: string): boolean {
	if (payload.recurrence === undefined)
		return payload.start.slice(0, 10) >= day;
	const last = lastEndOf(payload, "UTC");
	return last === undefined || last.toString().slice(0, 10) >= day;
}

/** Whether every date of a series is left out. */
export function isEmpty(payload: StoredPayload): boolean {
	const { recurrence } = payload;
	if (recurrence === undefined) return false;
	const parts = parseRule(recurrence.rule);
	if (parts.until === null && parts.count === null) return false;
	const left = recurrence.exceptions.filter(({ event }) => event === undefined);
	return left.length === allDates(payload, parts).length;
}

/** What a date of a series says; undefined for a time that is not one of its dates, or a date that was left out. */
export function dateOf(
	payload: StoredPayload,
	at: string,
): StoredDetails | undefined {
	const { recurrence } = payload;
	if (recurrence === undefined) return undefined;
	const exception = recurrence.exceptions.find((item) => item.at === at);
	if (exception !== undefined) return exception.event;
	if (at.includes("T") === payload.allDay) return undefined;
	const [found] = nextOccurrences(
		ruleOf(payload, recurrence.rule),
		dayOf(at),
		1,
	);
	return found !== undefined && startText(found, payload.allDay) === at
		? byRule(payload, at)
		: undefined;
}

/** The rule of an event without its end, to tell whether a series is at other times; undefined without a repeat. */
export function patternOf({ recurrence }: StoredPayload): string | undefined {
	return recurrence === undefined
		? undefined
		: formatRule({ ...parseRule(recurrence.rule), until: null, count: null });
}

/** The series with one date changed, or left out. */
export function withDate(
	payload: StoredPayload,
	at: string,
	event: StoredDetails | undefined,
): StoredPayload {
	const { rule, exceptions } = payload.recurrence!;
	return seriesOf(plain(payload), {
		rule,
		exceptions: [
			...exceptions.filter((item) => item.at !== at),
			{ at, ...(event === undefined ? {} : { event }) },
		],
	});
}

/** The series up to a date, without it; undefined for its first date, before which there is nothing. */
export function endBefore(
	payload: StoredPayload,
	at: string,
): StoredPayload | undefined {
	if (at <= payload.start) return undefined;
	const { rule, exceptions } = payload.recurrence!;
	return seriesOf(plain(payload), {
		rule: formatRule({
			...parseRule(rule),
			count: null,
			until: dayOf(at).subtract({ days: 1 }),
		}),
		exceptions,
	});
}

/** The rest of the series, from a date on. */
export function continueAt(payload: StoredPayload, at: string): StoredPayload {
	const { rule, exceptions } = payload.recurrence!;
	const parts = parseRule(rule);
	const before =
		parts.count === null
			? 0
			: allDates(payload, parts).filter((date) => date < at).length;
	return seriesOf(byRule(payload, at), {
		rule: formatRule({
			...parts,
			count: parts.count === null ? null : parts.count - before,
		}),
		exceptions,
	});
}

/** The details that a changed date keeps when its series changes. */
const KEPT = [
	"title",
	"description",
	"location",
	"url",
	"status",
	"reminders",
] as const;

/**
 * The exceptions of a series on the same series after a change. A date that was left out stays out. A changed date keeps
 * what differed from the others and gets the rest from the new series. The names of the dates move along with the start;
 * an exception whose date the new rule does not give is dropped.
 */
export function carryOver(
	before: StoredPayload,
	after: StoredPayload,
): StoredPayload {
	if (before.recurrence === undefined || after.recurrence === undefined) {
		return after;
	}
	const shift = dayOf(before.start).until(dayOf(after.start));
	const nameAfter = (at: string) =>
		`${dayOf(at).add(shift).toString()}${after.start.slice(10)}`;
	const exceptions = before.recurrence.exceptions.map(
		({ at, event }): StoredException => {
			const name = nameAfter(at);
			if (event === undefined) return { at: name };
			const was = byRule(before, at);
			const kept: StoredDetails = byRule(after, name);
			for (const field of KEPT) {
				if (stableStringify(event[field]) === stableStringify(was[field])) {
					continue;
				}
				if (event[field] === undefined) delete kept[field];
				else Object.assign(kept, { [field]: event[field] });
			}
			if (
				event.allDay === after.allDay &&
				(event.start !== was.start || event.end !== was.end)
			) {
				kept.start = event.start;
				if (event.end === undefined) delete kept.end;
				else kept.end = event.end;
			}
			return { at: name, event: kept };
		},
	);
	return seriesOf(plain(after), { rule: after.recurrence.rule, exceptions });
}

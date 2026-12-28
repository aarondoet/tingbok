/**
 * The fields of the recurrence builder, and their conversion to and from a stored recurrence.
 * The builder's fields are strings, as a form sends them, so the same conversion serves the
 * builder's preview and the server that receives the form.
 */
import {
	type ByDay,
	encodeRecurrence,
	formatRule,
	type Frequency,
	parseRecurrence,
	parseRule,
	RecurrenceError,
	type StoredRecurrence,
	type Weekday,
} from "./rule.ts";
import { Temporal } from "../time/index.ts";

/** The weekdays in week order, from Monday (the order `BYDAY` lists them in). */
const WEEKDAYS: readonly Weekday[] = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];

export interface RecurrenceForm {
	/** `WEEKLY`: the weekdays; `MONTHLY`: the ordinal and the weekday; the others only have the interval. */
	freq: Frequency;
	/** Digits; 1 is every day, week, month or year, 2 every other. */
	interval: string;
	weekdays: readonly Weekday[];
	/** `1` to `5`, `-1` for the last, or `day` for the day of the month of the first date. */
	ordinal: string;
	weekday: Weekday;
	/** The first date, `YYYY-MM-DD`. */
	date: string;
	/** The time, `HH:MM`. */
	time: string;
	end: "never" | "until" | "count";
	/** `YYYY-MM-DD`, used when the end is `until`. */
	until: string;
	/** Digits, used when the end is `count`. */
	count: string;
}

/** A new form for a start date and time: weekly, on the start date's weekday. */
export function newRecurrenceForm(start: {
	date: Temporal.PlainDate;
	time: string;
}): RecurrenceForm {
	const weekday = weekdayOf(start.date);
	return {
		freq: "WEEKLY",
		interval: "1",
		weekdays: [weekday],
		ordinal: "1",
		weekday,
		date: start.date.toString(),
		time: start.time,
		end: "never",
		until: "",
		count: "",
	};
}

/**
 * The stored recurrence for a form. Throws a `RecurrenceError` for a field the rule cannot take:
 * a weekly pattern without a weekday, an interval, ordinal, end or start that is not valid.
 */
export function recurrenceFromForm(form: RecurrenceForm): StoredRecurrence {
	const byDay = byDayOf(form);
	if (form.freq === "WEEKLY" && byDay.length === 0) {
		throw new RecurrenceError("no-weekday");
	}

	const rrule = formatRule({
		freq: form.freq,
		interval: Number(form.interval),
		byDay,
		bySetPos: [],
		until: form.end === "until" ? parseFormDate(form.until) : null,
		count: form.end === "count" ? Number(form.count) : null,
	});
	return encodeRecurrence(
		parseRecurrence({ rrule, dtstart: `${form.date}T${form.time}` }),
	);
}

/**
 * The form that shows a stored recurrence. Throws a `not-editable` `RecurrenceError` for a rule
 * the builder has no field for (BYSETPOS, exclusions, several ordinal weekdays).
 */
export function formFromRecurrence(stored: StoredRecurrence): RecurrenceForm {
	const recurrence = parseRecurrence(stored);
	const parts = parseRule(recurrence.rrule);
	if (parts.bySetPos.length > 0 || recurrence.exdates.length > 0) {
		throw new RecurrenceError("not-editable");
	}
	const start = recurrence.dtstart;
	const form = newRecurrenceForm({
		date: start.toPlainDate(),
		time: start.toPlainTime().toString({ smallestUnit: "minute" }),
	});
	const end = parts.until
		? { end: "until" as const, until: parts.until.toString() }
		: parts.count !== null
			? { end: "count" as const, count: String(parts.count) }
			: { end: "never" as const };

	const common = { freq: parts.freq, interval: String(parts.interval), ...end };

	if (parts.freq === "WEEKLY") {
		return {
			...form,
			...common,
			// Without weekdays the rule means that of the start, which the new form has.
			...(parts.byDay.length === 0
				? {}
				: { weekdays: sortWeekdays(parts.byDay.map((day) => day.weekday)) }),
		};
	}
	if (parts.byDay.length === 0) {
		return {
			...form,
			...common,
			...(parts.freq === "MONTHLY" ? { ordinal: "day" } : {}),
		};
	}
	const [only] = parts.byDay;
	if (parts.byDay.length !== 1 || only?.ordinal == null) {
		throw new RecurrenceError("not-editable");
	}
	return {
		...form,
		...common,
		ordinal: String(only.ordinal),
		weekday: only.weekday,
	};
}

/** The weekdays of the rule a form describes. */
function byDayOf(form: RecurrenceForm): ByDay[] {
	if (form.freq === "WEEKLY") {
		return sortWeekdays(form.weekdays).map((weekday) => ({
			weekday,
			ordinal: null,
		}));
	}
	return form.freq === "MONTHLY" && form.ordinal !== "day"
		? [{ weekday: form.weekday, ordinal: Number(form.ordinal) }]
		: [];
}

/**
 * The form for another first date and time, for a form whose start is entered elsewhere. A weekday that was only that of
 * the old date becomes that of the new one; weekdays somebody chose stay.
 */
export function moveRecurrenceForm(
	form: RecurrenceForm,
	start: { date: Temporal.PlainDate; time: string },
): RecurrenceForm {
	const { date, time, weekdays, weekday } = newRecurrenceForm(start);
	const before =
		form.date === "" ? undefined : weekdayOf(parseFormDate(form.date));
	return {
		...form,
		date,
		time,
		...(form.weekdays.length === 1 && form.weekdays[0] === before
			? { weekdays }
			: {}),
		...(form.weekday === before ? { weekday } : {}),
	};
}

function weekdayOf(date: Temporal.PlainDate): Weekday {
	return WEEKDAYS[date.dayOfWeek - 1] as Weekday;
}

function sortWeekdays(days: readonly Weekday[]): Weekday[] {
	return [...days].sort((a, b) => WEEKDAYS.indexOf(a) - WEEKDAYS.indexOf(b));
}

function parseFormDate(value: string): Temporal.PlainDate {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
		throw new RecurrenceError("invalid-until");
	}
	try {
		return Temporal.PlainDate.from(value);
	} catch {
		throw new RecurrenceError("invalid-until");
	}
}

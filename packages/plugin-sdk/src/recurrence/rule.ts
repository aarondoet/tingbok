/**
 * Recurrence rules: the subset of RFC 5545 that meeting types and calendar events use, expanded by
 * `rrule-temporal` on wall-clock values.
 *
 * A recurrence is stored as `{ rrule, dtstart, exdates }`. `rrule` is exactly the rule string the
 * library expands (`FREQ`, `INTERVAL`, `BYDAY`, `BYSETPOS`, `UNTIL` as a date, `COUNT`).
 * `dtstart` and `exdates` are wall-clock date-times without a zone, so no time zone is involved:
 * the library runs on a UTC carrier that holds the same wall-clock fields, and the results are
 * converted back.
 */
import { RRuleTemporal } from "rrule-temporal";
import { Temporal } from "../time/index.ts";

export type Weekday = "MO" | "TU" | "WE" | "TH" | "FR" | "SA" | "SU";
export type Frequency = (typeof FREQUENCIES)[number];
const FREQUENCIES = ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"] as const;

/** One `BYDAY` entry: a weekday, with an ordinal (`2TU`, `-1FR`) for monthly rules. */
export interface ByDay {
	readonly weekday: Weekday;
	readonly ordinal: number | null;
}

/** The parts of a rule string, read or written. */
export interface RuleParts {
	readonly freq: Frequency;
	readonly interval: number;
	/**
	 * Empty: a weekly rule uses dtstart's weekday, a monthly one dtstart's day of the month. A yearly rule has none; it
	 * uses dtstart's day and month.
	 */
	readonly byDay: readonly ByDay[];
	readonly bySetPos: readonly number[];
	/** Inclusive: the whole day is included. */
	readonly until: Temporal.PlainDate | null;
	/** Counts dtstart and the occurrences that are later excluded. */
	readonly count: number | null;
}

/** The stored form, as it is kept in the database. */
export interface StoredRecurrence {
	rrule: string;
	dtstart: string;
	exdates?: readonly string[];
}

/** A parsed recurrence: the rule string as stored, and the wall-clock start and exclusions. */
export interface Recurrence {
	readonly rrule: string;
	readonly dtstart: Temporal.PlainDateTime;
	readonly exdates: readonly Temporal.PlainDateTime[];
}

export type RecurrenceErrorCode =
	| "malformed"
	| "unknown-part"
	| "repeated-part"
	| "missing-freq"
	| "invalid-freq"
	| "invalid-interval"
	| "invalid-byday"
	| "invalid-ordinal"
	| "ordinal-not-monthly"
	| "invalid-bysetpos"
	| "bysetpos-without-byday"
	| "until-and-count"
	| "invalid-until"
	| "invalid-count"
	| "invalid-dtstart"
	| "invalid-exdate"
	| "exdate-time"
	| "no-weekday"
	| "not-editable";

/** A rule or a stored recurrence that is outside the subset, or is not valid. */
export class RecurrenceError extends Error {
	readonly code: RecurrenceErrorCode;

	constructor(code: RecurrenceErrorCode) {
		super(`Invalid recurrence: ${code}`);
		this.name = "RecurrenceError";
		this.code = code;
	}
}

const KEYS = new Set([
	"FREQ",
	"INTERVAL",
	"BYDAY",
	"BYSETPOS",
	"UNTIL",
	"COUNT",
]);
const BY_DAY_TOKEN = /^(-?\d+)?(MO|TU|WE|TH|FR|SA|SU)$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;

/** Reads a rule string. Throws a `RecurrenceError` for anything outside the subset. */
export function parseRule(rrule: string): RuleParts {
	const values = new Map<string, string>();
	for (const token of rrule.split(";")) {
		const equals = token.indexOf("=");
		if (equals <= 0) throw new RecurrenceError("malformed");
		const key = token.slice(0, equals);
		if (!KEYS.has(key)) throw new RecurrenceError("unknown-part");
		if (values.has(key)) throw new RecurrenceError("repeated-part");
		values.set(key, token.slice(equals + 1));
	}

	const freq = values.get("FREQ");
	if (freq === undefined) throw new RecurrenceError("missing-freq");
	if (!isFrequency(freq)) {
		throw new RecurrenceError("invalid-freq");
	}

	const interval = parseCount(
		values.get("INTERVAL") ?? "1",
		"invalid-interval",
	);
	const byDay = parseByDay(values.get("BYDAY"), freq);
	const bySetPos = parseBySetPos(values.get("BYSETPOS"));
	if (bySetPos.length > 0 && byDay.length === 0) {
		throw new RecurrenceError("bysetpos-without-byday");
	}
	const until = parseUntil(values.get("UNTIL"));
	const countValue = values.get("COUNT");
	if (until !== null && countValue !== undefined) {
		throw new RecurrenceError("until-and-count");
	}
	const count =
		countValue === undefined ? null : parseCount(countValue, "invalid-count");

	return { freq, interval, byDay, bySetPos, until, count };
}

/**
 * Writes a rule string in the canonical order, after checking it with `parseRule`. Throws a
 * `RecurrenceError` for parts outside the subset.
 */
export function formatRule(parts: RuleParts): string {
	const tokens = [`FREQ=${parts.freq}`];
	if (parts.interval !== 1) tokens.push(`INTERVAL=${parts.interval}`);
	if (parts.byDay.length > 0) {
		tokens.push(
			`BYDAY=${parts.byDay
				.map((day) => `${day.ordinal ?? ""}${day.weekday}`)
				.join(",")}`,
		);
	}
	if (parts.bySetPos.length > 0) {
		tokens.push(`BYSETPOS=${parts.bySetPos.join(",")}`);
	}
	if (parts.until !== null) {
		tokens.push(`UNTIL=${parts.until.toString().replaceAll("-", "")}`);
	}
	if (parts.count !== null) tokens.push(`COUNT=${parts.count}`);
	const rrule = tokens.join(";");
	parseRule(rrule);
	return rrule;
}

/** Reads and checks a stored recurrence. */
export function parseRecurrence(stored: StoredRecurrence): Recurrence {
	parseRule(stored.rrule);
	const dtstart = parseDateTime(stored.dtstart, "invalid-dtstart");
	const exdates = (stored.exdates ?? []).map((value) => {
		const exdate = parseDateTime(value, "invalid-exdate");
		if (!exdate.toPlainTime().equals(dtstart.toPlainTime())) {
			throw new RecurrenceError("exdate-time");
		}
		return exdate;
	});
	return { rrule: stored.rrule, dtstart, exdates };
}

/** The stored form of a recurrence; `exdates` is left out when there are none. */
export function encodeRecurrence(recurrence: Recurrence): StoredRecurrence {
	const stored: StoredRecurrence = {
		rrule: recurrence.rrule,
		dtstart: recurrence.dtstart.toString(),
	};
	if (recurrence.exdates.length > 0) {
		stored.exdates = recurrence.exdates.map((exdate) => exdate.toString());
	}
	return stored;
}

/** The occurrences whose date is from `from` to `to`, both inclusive, in order. */
export function occurrencesBetween(
	recurrence: Recurrence,
	from: Temporal.PlainDate,
	to: Temporal.PlainDate,
): Temporal.PlainDateTime[] {
	return expand(recurrence)
		.all((occurrence) => {
			const date = occurrence.toPlainDateTime().toPlainDate();
			return Temporal.PlainDate.compare(date, to) <= 0;
		})
		.map((occurrence) => occurrence.toPlainDateTime())
		.filter(
			(occurrence) =>
				Temporal.PlainDate.compare(occurrence.toPlainDate(), from) >= 0,
		);
}

/** The first `count` occurrences, from dtstart on (fewer when the rule ends). */
export function firstOccurrences(
	recurrence: Recurrence,
	count: number,
): Temporal.PlainDateTime[] {
	if (count < 1) return [];
	return expand(recurrence)
		.all((_occurrence, index) => index < count)
		.map((occurrence) => occurrence.toPlainDateTime());
}

/** The first `count` occurrences whose date is `from` or later (fewer when the rule ends). */
export function nextOccurrences(
	recurrence: Recurrence,
	from: Temporal.PlainDate,
	count: number,
): Temporal.PlainDateTime[] {
	if (count < 1) return [];
	const found: Temporal.PlainDateTime[] = [];
	expand(recurrence).all((occurrence) => {
		const value = occurrence.toPlainDateTime();
		if (Temporal.PlainDate.compare(value.toPlainDate(), from) >= 0) {
			found.push(value);
		}
		return found.length < count;
	});
	return found;
}

/** The library gives up after this many dates: a daily rule of more than a hundred years. */
const MAX_DATES = 50_000;

/**
 * The library reads the global `Temporal` object and does not import it. A runtime without a
 * native `Temporal` gets the accessor's polyfill as the global; a native one is never replaced.
 */
export function ensureTemporalGlobal(
	target: { Temporal?: unknown } = globalThis,
): void {
	if (target.Temporal === undefined) target.Temporal = Temporal;
}

ensureTemporalGlobal();

function expand(recurrence: Recurrence): RRuleTemporal {
	const carrier = (value: Temporal.PlainDateTime) =>
		value.toZonedDateTime("UTC");
	return new RRuleTemporal({
		rruleString: recurrence.rrule,
		dtstart: carrier(recurrence.dtstart),
		exDate: recurrence.exdates.map(carrier),
		maxIterations: MAX_DATES,
	});
}

function isFrequency(value: string): value is Frequency {
	return (FREQUENCIES as readonly string[]).includes(value);
}

function parseCount(value: string, code: RecurrenceErrorCode): number {
	if (!/^\d+$/.test(value) || Number(value) < 1) {
		throw new RecurrenceError(code);
	}
	return Number(value);
}

function parseByDay(value: string | undefined, freq: Frequency): ByDay[] {
	if (value === undefined) return [];
	if (freq === "YEARLY") throw new RecurrenceError("invalid-byday");
	const seen = new Set<string>();
	return value.split(",").map((token) => {
		const match = BY_DAY_TOKEN.exec(token);
		if (match === null || seen.has(token)) {
			throw new RecurrenceError("invalid-byday");
		}
		seen.add(token);
		const [, ordinalText, weekday] = match;
		if (ordinalText === undefined) {
			return { weekday: weekday as Weekday, ordinal: null };
		}
		if (freq !== "MONTHLY") throw new RecurrenceError("ordinal-not-monthly");
		const ordinal = Number(ordinalText);
		if (ordinal === 0 || ordinal < -5 || ordinal > 5) {
			throw new RecurrenceError("invalid-ordinal");
		}
		return { weekday: weekday as Weekday, ordinal };
	});
}

function parseBySetPos(value: string | undefined): number[] {
	if (value === undefined) return [];
	return value.split(",").map((token) => {
		const position = /^-?\d+$/.test(token) ? Number(token) : 0;
		if (position === 0 || Math.abs(position) > 366) {
			throw new RecurrenceError("invalid-bysetpos");
		}
		return position;
	});
}

function parseUntil(value: string | undefined): Temporal.PlainDate | null {
	if (value === undefined) return null;
	if (!/^\d{8}$/.test(value)) throw new RecurrenceError("invalid-until");
	try {
		return Temporal.PlainDate.from(
			`${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}`,
		);
	} catch {
		throw new RecurrenceError("invalid-until");
	}
}

function parseDateTime(
	value: string,
	code: RecurrenceErrorCode,
): Temporal.PlainDateTime {
	if (!DATE_TIME.test(value)) throw new RecurrenceError(code);
	try {
		return Temporal.PlainDateTime.from(value);
	} catch {
		throw new RecurrenceError(code);
	}
}

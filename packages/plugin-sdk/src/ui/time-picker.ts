/** The time logic of `TimePicker`: the list of times, reading typed times and clock changes. */
import { Temporal } from "../time/index.ts";

const DAY_MINUTES = 24 * 60;

/** The times of a day every `step` minutes from midnight, within `min` and `max`. */
export function timeSlots(
	step: number,
	min?: Temporal.PlainTime,
	max?: Temporal.PlainTime,
): Temporal.PlainTime[] {
	const slots: Temporal.PlainTime[] = [];
	for (let minutes = 0; minutes < DAY_MINUTES; minutes += step) {
		const time = new Temporal.PlainTime(Math.floor(minutes / 60), minutes % 60);
		if (isTimeInRange(time, min, max)) slots.push(time);
	}
	return slots;
}

export function isTimeInRange(
	time: Temporal.PlainTime,
	min: Temporal.PlainTime | undefined,
	max: Temporal.PlainTime | undefined,
): boolean {
	return (
		(!min || Temporal.PlainTime.compare(time, min) >= 0) &&
		(!max || Temporal.PlainTime.compare(time, max) <= 0)
	);
}

/** The lower-case markers of morning and afternoon on a 12-hour clock. */
export type DayPeriods = { am: string; pm: string };

const MARKER = (text: string) =>
	text
		.toLowerCase()
		.replaceAll(/[\d:.\s]/gu, "")
		.trim();

/**
 * The day period markers of the locale's clock, read from 01:00 and 13:00 as the locale formats
 * them; `undefined` for a 24-hour clock.
 */
export function dayPeriods(
	formatted01: string,
	formatted13: string,
): DayPeriods | undefined {
	const am = MARKER(formatted01);
	const pm = MARKER(formatted13);
	return am && pm && am !== pm ? { am, pm } : undefined;
}

/**
 * A typed time: `14:30`, `9.05`, `9`, `1430`, or on a 12-hour clock also `2:30 PM`, `2p`. A time
 * without a marker counts as 24-hour. `undefined` when it is no valid time.
 */
export function parseTime(
	text: string,
	periods: DayPeriods | undefined,
): Temporal.PlainTime | undefined {
	const numbers = text.match(/\d+/g);
	if (!numbers || numbers.length > 2) return undefined;
	const [hours, minute] =
		numbers.length === 2
			? [Number(numbers[0]), Number(numbers[1])]
			: numbers[0]!.length <= 2
				? [Number(numbers[0]), 0]
				: numbers[0]!.length <= 4
					? [Number(numbers[0]!.slice(0, -2)), Number(numbers[0]!.slice(-2))]
					: [NaN, NaN];
	let hour = hours;
	const marker = MARKER(text);
	const period = !marker
		? undefined
		: (periods && marker === periods.pm) || "pm".startsWith(marker)
			? "pm"
			: (periods && marker === periods.am) || "am".startsWith(marker)
				? "am"
				: "unknown";
	if (period === "unknown") return undefined;
	if (period) {
		if (hour < 1 || hour > 12) return undefined;
		hour = (hour % 12) + (period === "pm" ? 12 : 0);
	}
	if (!(hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59)) {
		return undefined;
	}
	return new Temporal.PlainTime(hour, minute);
}

/** What a clock change does to a wall-clock time on a day. */
export type ClockIssue =
	{ kind: "gap"; becomes: Temporal.PlainTime } | { kind: "ambiguous" };

/**
 * Whether `time` on `date` in `timeZone` does not exist (the clocks jump over it; it becomes the
 * time Temporal's `compatible` rule gives) or exists twice (the first occurrence counts).
 */
export function clockIssue(
	date: Temporal.PlainDate,
	time: Temporal.PlainTime,
	timeZone: string,
): ClockIssue | undefined {
	const wall = date.toPlainDateTime(time);
	const earlier = wall.toZonedDateTime(timeZone, { disambiguation: "earlier" });
	const later = wall.toZonedDateTime(timeZone, { disambiguation: "later" });
	const compatible = wall.toZonedDateTime(timeZone);
	if (!compatible.toPlainTime().equals(time)) {
		return { kind: "gap", becomes: compatible.toPlainTime() };
	}
	return earlier.equals(later) ? undefined : { kind: "ambiguous" };
}

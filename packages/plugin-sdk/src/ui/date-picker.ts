/** The date logic of `DatePicker`: the month grid, keyboard moves and reading typed dates. */
import { Temporal } from "../time/index.ts";

/** An ISO weekday number: 1 is Monday, 7 is Sunday. */
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export type DateField = "year" | "month" | "day";

/**
 * The weeks of a month, each seven days long and starting on `firstDay`; days of the neighbouring
 * months are `undefined`. Built from calendar dates only, so days with a clock change are ordinary.
 */
export function monthGrid(
	month: Temporal.PlainYearMonth,
	firstDay: Weekday,
): (Temporal.PlainDate | undefined)[][] {
	const first = month.toPlainDate({ day: 1 });
	const lead = (first.dayOfWeek - firstDay + 7) % 7;
	const cells: (Temporal.PlainDate | undefined)[] = [
		...Array.from({ length: lead }, () => undefined),
		...Array.from({ length: month.daysInMonth }, (_, i) =>
			first.add({ days: i }),
		),
	];
	while (cells.length % 7 !== 0) cells.push(undefined);
	return Array.from({ length: cells.length / 7 }, (_, week) =>
		cells.slice(week * 7, week * 7 + 7),
	);
}

/** A date for each weekday column, in column order (for formatting the weekday names). */
export function weekdays(firstDay: Weekday): Temporal.PlainDate[] {
	// 2024-01-01 was a Monday.
	const monday = Temporal.PlainDate.from("2024-01-01");
	return Array.from({ length: 7 }, (_, i) =>
		monday.add({ days: (firstDay - 1 + i) % 7 }),
	);
}

/**
 * Where a key moves the focused day in the calendar (the ARIA date picker pattern): arrows by day
 * and week, Home and End to the ends of the week, Page Up and Down by month, with Shift by year.
 * `undefined` for other keys. Left and right are logical; the component swaps them for RTL.
 */
export function moveDate(
	date: Temporal.PlainDate,
	key: string,
	firstDay: Weekday,
	shift = false,
): Temporal.PlainDate | undefined {
	const offset = (date.dayOfWeek - firstDay + 7) % 7;
	switch (key) {
		case "ArrowRight":
			return date.add({ days: 1 });
		case "ArrowLeft":
			return date.subtract({ days: 1 });
		case "ArrowDown":
			return date.add({ weeks: 1 });
		case "ArrowUp":
			return date.subtract({ weeks: 1 });
		case "Home":
			return date.subtract({ days: offset });
		case "End":
			return date.add({ days: 6 - offset });
		case "PageDown":
			return date.add(shift ? { years: 1 } : { months: 1 });
		case "PageUp":
			return date.subtract(shift ? { years: 1 } : { months: 1 });
		default:
			return undefined;
	}
}

export function isInRange(
	date: Temporal.PlainDate,
	min: Temporal.PlainDate | undefined,
	max: Temporal.PlainDate | undefined,
): boolean {
	return (
		(!min || Temporal.PlainDate.compare(date, min) >= 0) &&
		(!max || Temporal.PlainDate.compare(date, max) <= 0)
	);
}

export function clampDate(
	date: Temporal.PlainDate,
	min: Temporal.PlainDate | undefined,
	max: Temporal.PlainDate | undefined,
): Temporal.PlainDate {
	if (min && Temporal.PlainDate.compare(date, min) < 0) return min;
	if (max && Temporal.PlainDate.compare(date, max) > 0) return max;
	return date;
}

/** A date whose year, month and day differ, so their order shows in its formatted form. */
export const SAMPLE_DATE = Temporal.PlainDate.from("2033-11-22");

/**
 * The order of year, month and day in the locale's numeric date format, read from `SAMPLE_DATE`
 * as the locale formats it. ISO order when the sample has no Latin digits.
 */
export function dateOrder(formattedSample: string): DateField[] {
	const positions: [DateField, number][] = [
		["year", formattedSample.indexOf("2033")],
		["month", formattedSample.indexOf("11")],
		["day", formattedSample.indexOf("22")],
	];
	if (positions.some(([, at]) => at < 0)) return ["year", "month", "day"];
	return positions.sort((a, b) => a[1] - b[1]).map(([field]) => field);
}

const ISO_DATE = /^\s*(\d{4})-(\d{1,2})-(\d{1,2})\s*$/;

/**
 * A typed date: an ISO date, or three numbers in the locale's `order` with any separators. A
 * two-digit year counts as 20xx. `undefined` when it is no valid date.
 */
export function parseDate(
	text: string,
	order: readonly DateField[],
): Temporal.PlainDate | undefined {
	const iso = ISO_DATE.exec(text);
	const numbers = iso ? iso.slice(1) : text.match(/\d+/g);
	if (!numbers || numbers.length !== 3) return undefined;
	const fields = iso ? ["year", "month", "day"] : order;
	const parts = Object.fromEntries(
		fields.map((field, i) => [field, Number(numbers[i])]),
	) as Record<DateField, number>;
	const year = parts.year < 100 ? 2000 + parts.year : parts.year;
	try {
		return Temporal.PlainDate.from(
			{ year, month: parts.month, day: parts.day },
			{ overflow: "reject" },
		);
	} catch {
		return undefined;
	}
}

/*
 * What an event says, as the calendar stores it (wall-clock values as ISO text), and the forms it is given and written
 * in: a plugin's (`CalendarEventDetails`) and that of the calendar text.
 */
import { Temporal } from "@tingbok/plugin-sdk/time";
import type { IcsDetails, IcsEvent, IcsStatus } from "./ics.ts";
import { seriesOf } from "./series.ts";
import type {
	CalendarBeforeWrite,
	CalendarDateDetails,
	CalendarEventDetails,
} from "./types.ts";
import { type WallClock, wallClockOf, wallClockText } from "./values.ts";

/** What an event says, or one changed date of a series. */
export interface StoredDetails {
	title: string;
	start: string;
	end?: string;
	allDay: boolean;
	description?: string;
	location?: string;
	url?: string;
	status: "confirmed" | "tentative" | "cancelled";
	/** Minutes before the start, the earliest reminder first; absent without reminders. */
	reminders?: number[];
}

/** A date of a series that differs from the others. */
export interface StoredException {
	/** The start the rule gives. */
	at: string;
	/** What this date says instead; without it the date is left out. */
	event?: StoredDetails;
}

/** An event as the calendar stores it. */
export interface StoredPayload extends StoredDetails {
	/** For a series, whose first date is `start` to `end`: the rule, and the dates that differ, by their time. */
	recurrence?: { rule: string; exceptions: StoredException[] };
}

/** Deterministic JSON: object keys sorted, so equal values have equal text. */
export function stableStringify(value: unknown): string {
	if (Array.isArray(value)) {
		return `[${value.map((item) => stableStringify(item ?? null)).join(",")}]`;
	}
	if (value !== null && typeof value === "object") {
		const entries = Object.entries(value as Record<string, unknown>)
			.filter(([, item]) => item !== undefined)
			.sort(([a], [b]) => (a < b ? -1 : 1));
		return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(",")}}`;
	}
	return JSON.stringify(value);
}

/** The earliest reminder: four weeks before the start. */
const MAX_REMINDER = 40_320;

/** The reminders of an event as they are stored: each once, the earliest first. */
function remindersOf(
	reminders: NonNullable<CalendarEventDetails["reminders"]>,
): number[] {
	for (const { minutesBefore } of reminders) {
		if (
			!Number.isInteger(minutesBefore) ||
			minutesBefore < 0 ||
			minutesBefore > MAX_REMINDER
		) {
			throw new RangeError(
				`A reminder is 0 to ${MAX_REMINDER} whole minutes before the start: ${minutesBefore}`,
			);
		}
	}
	return [...new Set(reminders.map((item) => item.minutesBefore))].sort(
		(a, b) => b - a,
	);
}

/** The stored form of an event: wall-clock text, whether it is all day, and how it repeats. */
export function payloadOf(
	input: Pick<CalendarBeforeWrite, keyof CalendarEventDetails>,
): StoredPayload {
	const details = storedOf(input);
	return input.recurrence === undefined
		? details
		: seriesOf(details, {
				rule: input.recurrence.rule,
				exceptions: (input.recurrence.exceptions ?? []).map(
					({ at, event }) => ({
						at: wallClockText(at),
						...(event === undefined ? {} : { event: storedOf(event) }),
					}),
				),
			});
}

function storedOf(
	input: Pick<CalendarBeforeWrite, keyof CalendarDateDetails>,
): StoredDetails {
	const reminders = remindersOf(input.reminders ?? []);
	const allDay = input.start instanceof Temporal.PlainDate;
	if (input.end !== undefined) {
		const endIsDate = input.end instanceof Temporal.PlainDate;
		if (endIsDate !== allDay) {
			throw new RangeError(
				"An event's start and end are both dates or both times",
			);
		}
		if (
			input.end instanceof Temporal.PlainDateTime &&
			Temporal.PlainDateTime.compare(
				input.end,
				input.start as Temporal.PlainDateTime,
			) < 0
		) {
			throw new RangeError("An event ends before it starts");
		}
	}
	return {
		title: input.title,
		start: wallClockText(input.start),
		...(input.end === undefined ? {} : { end: wallClockText(input.end) }),
		allDay,
		...(input.description ? { description: input.description } : {}),
		...(input.location ? { location: input.location } : {}),
		...(input.url ? { url: input.url } : {}),
		status: input.status ?? "confirmed",
		...(reminders.length === 0 ? {} : { reminders }),
	};
}

const STATUS: Record<StoredDetails["status"], IcsStatus> = {
	confirmed: "CONFIRMED",
	tentative: "TENTATIVE",
	cancelled: "CANCELLED",
};

/** What a stored event says, as the calendar text writes it (`buildICS`). */
export function icsOf(payload: StoredPayload): Omit<IcsEvent, "uid" | "stamp"> {
	const { recurrence } = payload;
	return {
		...icsDetailsOf(payload),
		...(recurrence === undefined
			? {}
			: {
					recurrence: {
						rule: recurrence.rule,
						exceptions: recurrence.exceptions.map(({ at, event }) => ({
							at: wallClockOf(at),
							...(event === undefined ? {} : { event: icsDetailsOf(event) }),
						})),
					},
				}),
	};
}

function icsDetailsOf(details: StoredDetails): IcsDetails {
	const { title, description, location, url, reminders, status } = details;
	return {
		title,
		...wallClocksOf(details),
		...(description === undefined ? {} : { description }),
		...(location === undefined ? {} : { location }),
		...(url === undefined ? {} : { url }),
		...(reminders === undefined ? {} : { reminders }),
		status: STATUS[status],
	};
}

/** What a stored event says, as a plugin gave it. */
export function detailsOf(payload: StoredPayload): CalendarEventDetails {
	const { recurrence } = payload;
	return {
		...dateDetailsOf(payload),
		...(recurrence === undefined
			? {}
			: {
					recurrence: {
						rule: recurrence.rule,
						...(recurrence.exceptions.length === 0
							? {}
							: {
									exceptions: recurrence.exceptions.map(({ at, event }) => ({
										at: wallClockOf(at),
										...(event === undefined
											? {}
											: { event: dateDetailsOf(event) }),
									})),
								}),
					},
				}),
	};
}

/** What one date says, as a plugin gets it. */
export function dateDetailsOf(payload: StoredDetails): CalendarDateDetails {
	const { title, description, location, url, status, reminders } = payload;
	return {
		title,
		status,
		...wallClocksOf(payload),
		...(description === undefined ? {} : { description }),
		...(location === undefined ? {} : { location }),
		...(url === undefined ? {} : { url }),
		...(reminders === undefined
			? {}
			: { reminders: reminders.map((minutesBefore) => ({ minutesBefore })) }),
	};
}

/** The wall-clock values of a stored payload. */
export function wallClocksOf(payload: Pick<StoredDetails, "start" | "end">): {
	start: WallClock;
	end?: WallClock;
} {
	const start = wallClockOf(payload.start);
	return {
		start,
		...(payload.end === undefined ? {} : { end: wallClockOf(payload.end) }),
	};
}

/** A copy of an object without some of its fields. */
export function without<T extends object, K extends keyof T>(
	value: T,
	...keys: K[]
): Omit<T, K> {
	const copy = { ...value };
	for (const key of keys) delete copy[key];
	return copy;
}

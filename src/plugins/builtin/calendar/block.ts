/**
 * The `calendar` block ("Upcoming"): its front matter, the time window it shows, the calendars it may name, and
 * the Markdown list it captures. Pure: the server reads the events, this module decides what they mean.
 */
import { Temporal } from "@tingbok/plugin-sdk/time";
import * as v from "valibot";

/** The block type's name as a fence writes it (its alias is `upcoming`). */
export const BLOCK_LANG = "calendar";

/** The range a block shows when it names none. */
export const DEFAULT_RANGE = "P30D";

/** Whether a text is an ISO duration that Temporal reads. */
export function isDuration(text: string): boolean {
	try {
		Temporal.Duration.from(text);
		return true;
	} catch {
		return false;
	}
}

/** Whether a text is an ISO calendar date. */
function isPlainDate(text: string): boolean {
	try {
		Temporal.PlainDate.from(text);
		return true;
	} catch {
		return false;
	}
}

/** Whether a text is an ISO instant. */
function isInstant(text: string): boolean {
	try {
		Temporal.Instant.from(text);
		return true;
	} catch {
		return false;
	}
}

/**
 * The front matter of the block. `range` is an ISO duration after `from`; `from` is the protocol's start,
 * now, or a date; `calendars` lists shared calendar IDs, or `type` for the meeting type's shared calendar;
 * `captured` is the instant the body was last captured.
 */
export const blockData = v.object({
	range: v.optional(v.pipe(v.string(), v.check(isDuration, "duration"))),
	from: v.optional(
		v.union([
			v.literal("protocol"),
			v.literal("now"),
			v.pipe(v.string(), v.check(isPlainDate, "date")),
		]),
		"protocol",
	),
	calendars: v.optional(v.array(v.pipe(v.string(), v.minLength(1))), ["type"]),
	max: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
	captured: v.optional(
		v.pipe(
			v.string(),
			v.check(isInstant, "instant"),
			v.metadata({ undocumented: true }),
		),
	),
});

export type BlockData = v.InferOutput<typeof blockData>;

/** The part of the protocol a window depends on: its date (a date, or a date and a time). */
export interface WindowProtocol {
	readonly date: Temporal.PlainDate | Temporal.PlainDateTime;
}

/** The instants a block shows events between. */
export interface BlockWindow {
	readonly from: Temporal.Instant;
	readonly to: Temporal.Instant;
}

/** The start of a wall-clock date or date and time in a zone. A date is its first moment. */
function startOf(
	value: Temporal.PlainDate | Temporal.PlainDateTime,
	zone: string,
): Temporal.Instant {
	return value.toZonedDateTime(zone).toInstant();
}

/**
 * The window of a block: from its `from`, for its `range`, both in the zone. The range is added on the zoned
 * date, so a day that the clocks change still counts as a day.
 */
export function windowOf(
	data: BlockData,
	protocol: WindowProtocol,
	now: Temporal.Instant,
	zone: string,
): BlockWindow {
	const from =
		data.from === "protocol"
			? startOf(protocol.date, zone)
			: data.from === "now"
				? now
				: startOf(Temporal.PlainDate.from(data.from), zone);
	const range = Temporal.Duration.from(data.range ?? DEFAULT_RANGE);
	const to = from.toZonedDateTimeISO(zone).add(range).toInstant();
	return { from, to };
}

/**
 * The shared calendars a block names: `type` stands for the meeting type's shared calendar (when it has one),
 * every other entry is taken as it is. Each calendar appears once.
 */
export function sharedIdsOf(
	data: BlockData,
	typeSharedId: string | undefined,
): string[] {
	const names = data.calendars;
	const ids = names.flatMap((name) =>
		name === "type"
			? typeSharedId === undefined
				? []
				: [typeSharedId]
			: [name],
	);
	return [...new Set(ids)];
}

/** An event as the captured list writes it. `start` is the event's wall-clock start text. */
export interface CapturedEvent {
	readonly title: string;
	readonly start: string;
	readonly allDay: boolean;
	readonly calendarName: string;
}

/** The captured Markdown list: one line per event, `- 2026-12-24 09:00 Title (Calendar)`, at most `max` lines. */
export function captureBody(
	events: readonly CapturedEvent[],
	max?: number,
): string {
	const shown = max === undefined ? events : events.slice(0, max);
	return shown
		.map((event) => {
			const when = event.allDay
				? event.start.slice(0, 10)
				: `${event.start.slice(0, 10)} ${event.start.slice(11, 16)}`;
			const title = event.title.replace(/\s+/g, " ").trim();
			return `- ${when} ${title} (${event.calendarName})`;
		})
		.join("\n");
}

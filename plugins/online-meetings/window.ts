/*
 * When the room of a meeting is open. The date of a protocol is a wall-clock value; the instants follow from the
 * time zone of the meeting, so a change to or from summer time moves them with the clock on the wall.
 */
import type { ProtocolSummary } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";

export interface Window {
	opens: Temporal.Instant;
	/** The room closes at this moment at the latest; it closes earlier once the minutes are a draft. */
	closes: Temporal.Instant;
}

/**
 * The time a meeting can be joined: from `openMinutes` before its start to 24 hours after it, or, for a meeting
 * without a time, the whole day.
 */
export function windowOf(
	date: ProtocolSummary["date"],
	{ openMinutes, timeZone }: { openMinutes: number; timeZone: string },
): Window {
	if (date instanceof Temporal.PlainDateTime) {
		const start = date.toZonedDateTime(timeZone).toInstant();
		return {
			opens: start.subtract({ minutes: openMinutes }),
			closes: start.add({ hours: 24 }),
		};
	}
	return {
		opens: date.toZonedDateTime(timeZone).toInstant(),
		closes: date.add({ days: 1 }).toZonedDateTime(timeZone).toInstant(),
	};
}

/** The meeting is still to come or going on: afterwards its minutes are a draft, then published. */
const JOINABLE: readonly ProtocolSummary["status"][] = [
	"planned",
	"in-progress",
];

/** Whether the room of a meeting is not open yet, open, or closed for good. */
export function stateOf(
	{ opens, closes }: Window,
	status: ProtocolSummary["status"],
	now: Temporal.Instant,
): "early" | "open" | "ended" {
	if (!JOINABLE.includes(status)) return "ended";
	if (Temporal.Instant.compare(now, opens) < 0) return "early";
	return Temporal.Instant.compare(now, closes) < 0 ? "open" : "ended";
}

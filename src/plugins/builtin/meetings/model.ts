/*
 * The pure rules of `builtin:meetings`: which meeting blocks a tree holds, how a planned protocol's date is written
 * and which dates a recurrence has in a range. No database, no clock: the server gives the inputs.
 */
import type { SyntaxRoot } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { RRuleTemporal } from "rrule-temporal";
import * as v from "valibot";
import { BLOCK_LANG, type MeetingBlockData, meetingBlock } from "./block.ts";

/** A date a planned protocol starts on: a date, or a date and a time of day. */
export type PlannedDate = Temporal.PlainDate | Temporal.PlainDateTime;

/** A meeting block that the compile gave its identity. */
export interface Meeting {
	readonly id: string;
	readonly data: MeetingBlockData;
}

/** The text of a planned protocol's `date` front-matter key: `YYYY-MM-DD`, or `YYYY-MM-DD HH:mm`. */
export function dateText(value: PlannedDate): string {
	return value instanceof Temporal.PlainDateTime
		? value.toString({ smallestUnit: "minute" }).replace("T", " ")
		: value.toString();
}

/** The origin key of the planned protocol a meeting creates. */
export function meetingOriginKey(meetingId: string): string {
	return `builtin:meetings/meeting:${meetingId}`;
}

/** The origin key of the planned protocol a recurrence creates for one date. */
export function recurrenceOriginKey(typeId: string, date: string): string {
	return `builtin:meetings/recurrence:${typeId}:${date}`;
}

/** The calendar source key of a protocol's event (one per protocol). */
export function protocolSourceKey(protocolId: string): string {
	return `builtin:meetings/meeting:${protocolId}`;
}

/**
 * The meeting blocks of a tree that the compile gave an identity, in document order. A block without an identity
 * (not compiled yet) or with invalid front matter is left out: nothing is planned from it.
 */
export function meetingsIn(tree: SyntaxRoot): Meeting[] {
	const found: Meeting[] = [];
	const visit = (nodes: readonly unknown[] | undefined) => {
		for (const node of nodes ?? []) {
			if (typeof node !== "object" || node === null) continue;
			const block = node as {
				type?: string;
				lang?: string;
				access?: string;
				frontMatter?: { data?: unknown };
				children?: unknown[];
			};
			// A meeting inside an internal scope is never planned, and its date and title stay internal.
			if (block.access === "internal") continue;
			if (block.type === "block" && block.lang === BLOCK_LANG) {
				const parsed = v.safeParse(meetingBlock, block.frontMatter?.data);
				if (parsed.success && parsed.output.id !== undefined) {
					found.push({ id: parsed.output.id, data: parsed.output });
				}
			}
			visit(block.children);
		}
	};
	visit((tree as { children?: unknown[] }).children);
	return found;
}

/** The date and time a meeting block names, as the planned protocol starts. */
export function plannedDateOf(data: { readonly date: string }): PlannedDate {
	const date = data.date;
	return date.length === 10
		? Temporal.PlainDate.from(date)
		: Temporal.PlainDateTime.from(date.replace(" ", "T"));
}

/** The date that the `date` key of a front matter names; undefined when it names none, as while it is typed. */
export function plannedDateIn(value: unknown): PlannedDate | undefined {
	if (typeof value !== "string" || !PLANNED_DATE.test(value)) return undefined;
	try {
		return plannedDateOf({ date: value });
	} catch {
		return undefined;
	}
}
const PLANNED_DATE = /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2})?$/;

/** A recurrence as the type stores it (`dtstart` as `YYYY-MM-DDTHH:mm`, with `exdates`). */
export interface StoredRecurrence {
	readonly rrule: string;
	readonly dtstart: string;
	readonly exdates?: readonly string[];
}

/**
 * The start times of a recurrence whose date lies in `[from, to]`, in order. The expansion runs on a UTC carrier
 * that holds the same wall-clock fields, as the core's recurrence module does, so no zone is involved.
 */
export function recurrenceStarts(
	recurrence: StoredRecurrence,
	from: Temporal.PlainDate,
	to: Temporal.PlainDate,
): Temporal.PlainDateTime[] {
	const carrier = (text: string) =>
		Temporal.PlainDateTime.from(text.replace(" ", "T")).toZonedDateTime("UTC");
	const expansion = new RRuleTemporal({
		rruleString: recurrence.rrule,
		dtstart: carrier(recurrence.dtstart),
		exDate: (recurrence.exdates ?? []).map(carrier),
	});
	return expansion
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

/*
 * When a rule fires. Pure: the caller supplies the protocol's facts and the zone from
 * `getTimezone()`, so the result is deterministic and DST-correct. Offsets are applied as wall-clock
 * arithmetic on a zoned date-time, so a day is a calendar day and an hour is an elapsed hour.
 */
import { Temporal } from "#lib/time/temporal.ts";

/** The protocol facts a fire time is computed from. */
export type FireFacts = {
	/** The zone from `getTimezone()` for the protocol. */
	zone: string;
	/** The wall-clock start written by the indexer, `null` until the protocol has been indexed. */
	startsAtLocal: Temporal.PlainDateTime | null;
	/** The protocol has a date and no time of day. */
	dateOnly: boolean;
	/** Somebody started the meeting: it is no longer planned. */
	started: boolean;
	/** The meeting type's usual start, used for a date-only protocol. */
	defaultStartTime: Temporal.PlainTime | null;
	createdAt: Temporal.Instant;
	publishedAt: Temporal.Instant | null;
	/** When the agenda was locked, `null` while it is not. */
	agendaLockedAt: Temporal.Instant | null;
	/** When what a plugin's trigger stands for happened; absent for a rule on one of core's triggers. */
	occurredAt?: Temporal.Instant;
};

/** The trigger of a stored rule, as `fireInstant` reads it. */
export type FireTrigger = { kind: string; offset?: string };

/**
 * The wall-clock start a start-based rule measures from. A date-only protocol uses the type's usual start on
 * its date; without one, there is no start and the rule has no instant.
 */
export function startOf(
	facts: Pick<FireFacts, "startsAtLocal" | "dateOnly" | "defaultStartTime">,
): Temporal.PlainDateTime | undefined {
	if (!facts.startsAtLocal) return undefined;
	if (!facts.dateOnly) return facts.startsAtLocal;
	if (!facts.defaultStartTime) return undefined;
	return facts.startsAtLocal
		.toPlainDate()
		.toPlainDateTime(facts.defaultStartTime);
}

/** How long after its instant a rule still counts as on time: a queue, a retry or a restart takes a while. */
const ON_TIME = Temporal.Duration.from({ minutes: 15 });

/**
 * Whether a rule before the start has missed its moment. One that is late, as for a meeting planned at short notice,
 * runs as long as the meeting is ahead; an invitation to a meeting that is over helps nobody. `at` is the rule's
 * instant.
 */
export function isTooLate(
	trigger: FireTrigger,
	facts: FireFacts,
	at: Temporal.Instant,
	now: Temporal.Instant,
): boolean {
	const start = startOf(facts);
	if (trigger.kind !== "before-start" || start === undefined) return false;
	const over =
		Temporal.Instant.compare(
			now,
			start.toZonedDateTime(facts.zone).toInstant(),
		) >= 0;
	return over && Temporal.Instant.compare(now, at.add(ON_TIME)) > 0;
}

/**
 * The instant a rule fires for a protocol, or `undefined` when the protocol does not give one yet (no start, not
 * started or not published). `before-start` subtracts the offset, the others add it. Any kind but core's is a
 * plugin's trigger.
 */
export function fireInstant(
	trigger: FireTrigger,
	facts: FireFacts,
): Temporal.Instant | undefined {
	const offset =
		trigger.offset === undefined
			? Temporal.Duration.from({ seconds: 0 })
			: Temporal.Duration.from(trigger.offset);
	let base: Temporal.ZonedDateTime;
	switch (trigger.kind) {
		case "before-start":
		case "after-start": {
			const start = startOf(facts);
			if (!start) return undefined;
			if (trigger.kind === "after-start" && !facts.started) return undefined;
			base = start.toZonedDateTime(facts.zone);
			break;
		}
		case "after-publish": {
			if (!facts.publishedAt) return undefined;
			base = facts.publishedAt.toZonedDateTimeISO(facts.zone);
			break;
		}
		case "after-lock": {
			if (!facts.agendaLockedAt) return undefined;
			base = facts.agendaLockedAt.toZonedDateTimeISO(facts.zone);
			break;
		}
		case "on-create":
			base = facts.createdAt.toZonedDateTimeISO(facts.zone);
			break;
		default: {
			if (!facts.occurredAt) return undefined;
			base = facts.occurredAt.toZonedDateTimeISO(facts.zone);
			break;
		}
	}
	const moved =
		trigger.kind === "before-start" ? base.subtract(offset) : base.add(offset);
	return moved.toInstant();
}

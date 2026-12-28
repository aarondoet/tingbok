import { describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { fireInstant, type FireFacts, isTooLate, startOf } from "./time.ts";

// Europe/Berlin changes to summer time on 2027-03-28 (02:00 becomes 03:00) and back on 2027-10-31.
const BERLIN = "Europe/Berlin";
const created = Temporal.Instant.from("2027-03-01T09:00:00Z");

const facts = (overrides: Partial<FireFacts> = {}): FireFacts => ({
	zone: BERLIN,
	startsAtLocal: Temporal.PlainDateTime.from("2027-03-28T12:00"),
	dateOnly: false,
	started: true,
	defaultStartTime: null,
	createdAt: created,
	publishedAt: null,
	agendaLockedAt: null,
	...overrides,
});

const at = (text: string) => Temporal.Instant.from(text);

describe("fireInstant", () => {
	it("fires the offset before the start in the protocol's zone", () => {
		expect(
			fireInstant(
				{ kind: "before-start", offset: "PT1H" },
				facts(),
			)?.toString(),
		).toBe("2027-03-28T09:00:00Z");
	});

	it("fires at the start itself without an offset", () => {
		// 12:00 in Berlin after the change to summer time is 10:00 UTC.
		expect(fireInstant({ kind: "before-start" }, facts())?.toString()).toBe(
			"2027-03-28T10:00:00Z",
		);
	});

	it("fires the offset after the start", () => {
		expect(
			fireInstant(
				{ kind: "after-start", offset: "PT30M" },
				facts(),
			)?.toString(),
		).toBe("2027-03-28T10:30:00Z");
	});

	it("has no instant after the start of a meeting that nobody started", () => {
		const planned = facts({ started: false });
		expect(
			fireInstant({ kind: "after-start", offset: "PT30M" }, planned),
		).toBeUndefined();
		// The start of a planned meeting is known all the same: a rule before it has an instant.
		expect(fireInstant({ kind: "before-start" }, planned)).toBeDefined();
	});

	it("subtracts a day as a wall-clock day across the change to summer time", () => {
		// Wall clock: 12:00 on 27 March (winter time, 11:00 UTC). An exact 24 hours would give 11:00 UTC too
		// only on the day itself; the day offset keeps the local 12:00 of the day before.
		const start = Temporal.PlainDateTime.from("2027-03-28T12:00");
		expect(
			fireInstant(
				{ kind: "before-start", offset: "P1D" },
				facts({ startsAtLocal: start }),
			)?.toString(),
		).toBe("2027-03-27T11:00:00Z");
	});

	it("fires an exact-hour offset in elapsed time across the change", () => {
		// 03:30 local on 28 March is 01:30 UTC; one elapsed hour earlier is 00:30 UTC (before the change).
		expect(
			fireInstant(
				{ kind: "before-start", offset: "PT1H" },
				facts({
					startsAtLocal: Temporal.PlainDateTime.from("2027-03-28T03:30"),
				}),
			)?.toString(),
		).toBe("2027-03-28T00:30:00Z");
	});

	it("resolves a start inside the spring gap to the later time (compatible)", () => {
		// 02:30 does not exist on 28 March in Berlin; the compatible rule reads it as 03:30 (01:30 UTC).
		expect(
			fireInstant(
				{ kind: "after-start" },
				facts({
					startsAtLocal: Temporal.PlainDateTime.from("2027-03-28T02:30"),
				}),
			)?.toString(),
		).toBe("2027-03-28T01:30:00Z");
	});

	it("keeps the same local time across the change back to winter time", () => {
		// 2027-10-31 is the change back; 10:00 local is 09:00 UTC before and after it.
		expect(
			fireInstant(
				{ kind: "before-start", offset: "PT0S" },
				facts({
					startsAtLocal: Temporal.PlainDateTime.from("2027-10-31T10:00"),
				}),
			)?.toString(),
		).toBe("2027-10-31T09:00:00Z");
	});

	it("measures a date-only protocol from the type's default start", () => {
		expect(
			fireInstant(
				{ kind: "before-start", offset: "PT1H" },
				facts({
					startsAtLocal: Temporal.PlainDateTime.from("2027-03-28T00:00"),
					dateOnly: true,
					defaultStartTime: Temporal.PlainTime.from("18:00"),
				}),
			)?.toString(),
		).toBe("2027-03-28T15:00:00Z");
	});

	it("has no start-based instant for a date-only protocol without a default start", () => {
		expect(
			fireInstant(
				{ kind: "before-start" },
				facts({
					startsAtLocal: Temporal.PlainDateTime.from("2027-03-28T00:00"),
					dateOnly: true,
				}),
			),
		).toBeUndefined();
	});

	it("has no start-based instant before the protocol is indexed", () => {
		expect(
			fireInstant({ kind: "before-start" }, facts({ startsAtLocal: null })),
		).toBeUndefined();
	});

	it("measures after-publish from the publishing instant", () => {
		expect(
			fireInstant(
				{ kind: "after-publish", offset: "PT2H" },
				facts({ publishedAt: at("2027-03-28T00:30:00Z") }),
			)?.toString(),
		).toBe("2027-03-28T02:30:00Z");
	});

	it("measures after-lock from the lock, and has no instant while the agenda is open", () => {
		expect(
			fireInstant(
				{ kind: "after-lock", offset: "PT2H" },
				facts({ agendaLockedAt: at("2027-03-28T09:00:00Z") }),
			)?.toString(),
		).toBe("2027-03-28T11:00:00Z");
		expect(fireInstant({ kind: "after-lock" }, facts())).toBeUndefined();
	});

	it("adds a day after the lock in wall-clock time, across the spring change to daylight time", () => {
		// Locked at 12:00 in Berlin on the day before the change (UTC+1); one day later it is 12:00 again, now UTC+2.
		expect(
			fireInstant(
				{ kind: "after-lock", offset: "P1D" },
				facts({ agendaLockedAt: at("2027-03-27T11:00:00Z") }),
			)?.toString(),
		).toBe("2027-03-28T10:00:00Z");
	});

	it("has no after-publish instant for an unpublished protocol", () => {
		expect(
			fireInstant({ kind: "after-publish" }, facts({ publishedAt: null })),
		).toBeUndefined();
	});

	it("measures on-create from the creation instant", () => {
		expect(fireInstant({ kind: "on-create" }, facts())?.toString()).toBe(
			created.toString(),
		);
		expect(
			fireInstant({ kind: "on-create", offset: "PT5M" }, facts())?.toString(),
		).toBe("2027-03-01T09:05:00Z");
	});

	it("measures a plugin's trigger from the occasion, and has no instant without one", () => {
		const trigger = { kind: "example:quorum/reached", offset: "PT5M" };
		const occurredAt = Temporal.Instant.from("2027-03-01T10:00:00Z");
		expect(fireInstant(trigger, facts({ occurredAt }))?.toString()).toBe(
			"2027-03-01T10:05:00Z",
		);
		expect(fireInstant(trigger, facts())).toBeUndefined();
	});

	it("throws on an offset that is not an ISO duration (the stored schema prevents it)", () => {
		expect(() =>
			fireInstant({ kind: "before-start", offset: "soon" }, facts()),
		).toThrow();
	});
});

describe("isTooLate", () => {
	const week = { kind: "before-start", offset: "P7D" };
	const late = (trigger: { kind: string; offset?: string }, now: string) =>
		isTooLate(trigger, facts(), fireInstant(trigger, facts())!, at(now));

	it("lets a rule that is late run while the start is ahead, and not after it", () => {
		// The start is 10:00 UTC on 28 March; the rule was due a week before.
		expect(late(week, "2027-03-21T10:00:00Z")).toBe(false);
		expect(late(week, "2027-03-28T09:59:59Z")).toBe(false);
		expect(late(week, "2027-03-28T10:00:00Z")).toBe(true);
		expect(late(week, "2028-01-01T00:00:00Z")).toBe(true);
	});

	it("lets a rule that is due at the start run then, also when its job is a little late", () => {
		const atStart = { kind: "before-start" };
		expect(late(atStart, "2027-03-28T10:00:00Z")).toBe(false);
		expect(late(atStart, "2027-03-28T10:15:00Z")).toBe(false);
		expect(late(atStart, "2027-03-28T10:15:01Z")).toBe(true);
	});

	it("is about rules before the start only", () => {
		expect(late({ kind: "after-start" }, "2028-01-01T00:00:00Z")).toBe(false);
		expect(late({ kind: "on-create" }, "2028-01-01T00:00:00Z")).toBe(false);
	});
});

describe("startOf", () => {
	it("uses the start of a timed protocol as it is", () => {
		expect(
			startOf(
				facts({
					startsAtLocal: Temporal.PlainDateTime.from("2027-03-28T12:00"),
				}),
			)?.toString(),
		).toBe("2027-03-28T12:00:00");
	});
});

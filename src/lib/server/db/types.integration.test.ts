import { defineRelations } from "drizzle-orm";
import { pgTable, text } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/postgres-js";
import { beforeAll, describe, expect, it } from "vitest";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { instantTz, plainDate, plainDateTime } from "./types.ts";

const meeting = pgTable("meeting", {
	id: text().primaryKey(),
	at: instantTz().notNull(),
	day: plainDate().notNull(),
	wallClock: plainDateTime("wall_clock").notNull(),
});
const note = pgTable("note", {
	id: text().primaryKey(),
	meetingId: text("meeting_id").notNull(),
});
const schema = { meeting, note };
const relations = defineRelations(schema, (r) => ({
	note: {
		meeting: r.one.meeting({ from: r.note.meetingId, to: r.meeting.id }),
	},
}));

const { sql } = await useTestDatabase();
const db = drizzle({ client: sql, relations });

// DST edges in Europe/Berlin: 02:00–03:00 on 2026-03-29 does not exist, 02:00–03:00 on
// 2026-10-25 occurs twice. Wall-clock values keep exactly what was written.
const rows = [
	{
		id: "spring",
		at: Temporal.ZonedDateTime.from(
			"2026-03-29T01:59:59.999999+01:00[Europe/Berlin]",
		).toInstant(),
		day: Temporal.PlainDate.from("2026-03-29"),
		wallClock: Temporal.PlainDateTime.from("2026-03-29T02:30"),
	},
	{
		id: "autumn-first",
		at: Temporal.ZonedDateTime.from(
			"2026-10-25T02:30:00+02:00[Europe/Berlin]",
		).toInstant(),
		day: Temporal.PlainDate.from("2026-10-25"),
		wallClock: Temporal.PlainDateTime.from("2026-10-25T02:30:00.123456"),
	},
	{
		id: "autumn-second",
		at: Temporal.ZonedDateTime.from(
			"2026-10-25T02:30:00+01:00[Europe/Berlin]",
		).toInstant(),
		day: Temporal.PlainDate.from("2026-10-25"),
		wallClock: Temporal.PlainDateTime.from("2026-10-25T02:30"),
	},
];

beforeAll(async () => {
	// raw-sql: test-only DDL for the scratch tables (migrations arrive with the database layer).
	await sql.unsafe(`
		CREATE TABLE meeting (id text PRIMARY KEY, at timestamptz NOT NULL, day date NOT NULL, wall_clock timestamp NOT NULL);
		CREATE TABLE note (id text PRIMARY KEY, meeting_id text NOT NULL);
	`);
	await db.insert(meeting).values(rows);
	await db
		.insert(note)
		.values(rows.map((row) => ({ id: `n-${row.id}`, meetingId: row.id })));
});

const expectSame = (actual: typeof rows) => {
	for (const row of rows) {
		const found = actual.find((a) => a.id === row.id)!;
		expect(found.at).toBeInstanceOf(Temporal.Instant);
		expect(found.at.equals(row.at)).toBe(true);
		expect(found.day).toBeInstanceOf(Temporal.PlainDate);
		expect(found.day.equals(row.day)).toBe(true);
		expect(found.wallClock).toBeInstanceOf(Temporal.PlainDateTime);
		expect(found.wallClock.equals(row.wallClock)).toBe(true);
	}
};

describe("Temporal column types against PostgreSQL", () => {
	it("round-trip as top-level columns", async () => {
		expectSame(await db.query.meeting.findMany());
	});

	it("round-trip inside a relation (JSON text format)", async () => {
		const notes = await db.query.note.findMany({ with: { meeting: true } });
		expectSame(notes.map((n) => n.meeting!));
	});

	it("stores instants in UTC and wall-clock values as written", async () => {
		// raw-sql: reads the stored text to check what PostgreSQL holds.
		const [raw] = await sql<{ at: string; wall: string }[]>`
			SELECT at::text AS at, wall_clock::text AS wall FROM meeting WHERE id = 'autumn-second'
		`;
		expect(raw).toEqual({
			at: "2026-10-25 01:30:00+00",
			wall: "2026-10-25 02:30:00",
		});
	});

	it("keeps the two occurrences of a repeated hour apart", async () => {
		const found = await db.query.meeting.findMany({
			where: { id: { in: ["autumn-first", "autumn-second"] } },
			orderBy: { at: "asc" },
		});
		expect(found.map((m) => m.id)).toEqual(["autumn-first", "autumn-second"]);
		expect(found[1]!.at.since(found[0]!.at).total("hours")).toBe(1);
	});
});

import { getTableConfig } from "drizzle-orm/pg-core";
import { Temporal } from "#lib/time/temporal.ts";
import { afterAll, describe, expect, it } from "vitest";
import { configFor } from "../../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../../config.ts";
import { connect } from "../client.ts";
import { migrateDatabase } from "../migrate.ts";
import { meetingType } from "./meeting-types.ts";

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 2);
afterAll(close);

describe("the meeting type table", () => {
	it("has no time-zone column: zones come from the instance setting", () => {
		const columns = getTableConfig(meetingType).columns.map(
			(column) => column.name,
		);
		expect(columns).toEqual([
			"id",
			"name",
			"short_name",
			"anonymous_read",
			"indexing",
			"recurrence",
			"default_start_time",
			"default_duration",
			"agenda_start",
			"agenda_end",
			"fields",
			"rules",
			"plugin_config",
			"template_id",
		]);
		expect(columns.some((name) => /zone/.test(name))).toBe(false);
	});

	it("fills in the defaults of the new columns", async () => {
		// raw-sql: a type with only the required columns, to read the defaults back.
		const [row] = await database.sql`
			INSERT INTO meeting_type (name, short_name) VALUES ('Defaults', 'DF') RETURNING indexing, anonymous_read, agenda_start, agenda_end, fields, rules, recurrence, default_start_time, default_duration`;
		expect(row).toEqual({
			indexing: "inherit",
			anonymous_read: false,
			agenda_start: [],
			agenda_end: [],
			fields: [],
			rules: [],
			recurrence: null,
			default_start_time: null,
			default_duration: null,
		});
	});

	it("requires a name and a short name", async () => {
		await expect(
			// raw-sql: a type without a short name, which the column must reject.
			database.sql`INSERT INTO meeting_type (name) VALUES ('No short name')`,
		).rejects.toThrow(/short_name/);
	});

	it("keeps names unique and 1 to 80 characters long", async () => {
		await database.sql`INSERT INTO meeting_type (name, short_name) VALUES ('Names', 'NM')`;
		await expect(
			// raw-sql: a duplicate name, which the unique constraint must reject.
			database.sql`INSERT INTO meeting_type (name, short_name) VALUES ('Names', 'NM2')`,
		).rejects.toThrow(/meeting_type_name_key/);
		await expect(
			// raw-sql: an empty name, which the length check must reject.
			database.sql`INSERT INTO meeting_type (name, short_name) VALUES ('', 'EM')`,
		).rejects.toThrow(/meeting_type_name/);
		await expect(
			// raw-sql: an 81-character name, which the length check must reject.
			database.sql`INSERT INTO meeting_type (name, short_name) VALUES (${"x".repeat(81)}, 'LN')`,
		).rejects.toThrow(/meeting_type_name/);
	});

	it("accepts a short name of letters, digits and hyphens, and rejects anything else", async () => {
		for (const shortName of ["a", "Bm-1", "A".repeat(16)]) {
			// raw-sql: short names the pattern accepts.
			await database.sql`INSERT INTO meeting_type (name, short_name) VALUES (${`Accepted ${shortName}`}, ${shortName})`;
		}
		for (const shortName of ["-x", "a_b", "a b", "A".repeat(17), ""]) {
			await expect(
				// raw-sql: short names the pattern must reject.
				database.sql`INSERT INTO meeting_type (name, short_name) VALUES (${`Rejected ${shortName}`}, ${shortName})`,
			).rejects.toThrow(/meeting_type_short_name/);
		}
	});

	it("treats short names that differ only in case as the same", async () => {
		await database.sql`INSERT INTO meeting_type (name, short_name) VALUES ('Board', 'BM')`;
		await expect(
			// raw-sql: the same short name in another case, which the case-insensitive index must reject.
			database.sql`INSERT INTO meeting_type (name, short_name) VALUES ('Board two', 'bm')`,
		).rejects.toThrow(/meeting_type_short_name_lower/);
		// raw-sql: a short name that is free once the case is ignored.
		await database.sql`INSERT INTO meeting_type (name, short_name) VALUES ('Board one', 'Bm-7')`;
		// raw-sql: lookups by short name are case-insensitive; the stored casing is kept.
		expect(
			await database.sql`SELECT short_name FROM meeting_type WHERE lower(short_name) = lower('bM')`,
		).toEqual([{ short_name: "BM" }]);
	});

	it("accepts only the three indexing values", async () => {
		await database.sql`INSERT INTO meeting_type (name, short_name, indexing) VALUES ('Indexed', 'IX', 'noindex')`;
		await expect(
			// raw-sql: a value outside the three the check allows.
			database.sql`INSERT INTO meeting_type (name, short_name, indexing) VALUES ('Maybe', 'MB', 'maybe')`,
		).rejects.toThrow(/meeting_type_indexing/);
	});

	it("requires a positive default duration and JSON of the right shape", async () => {
		await expect(
			// raw-sql: a zero duration, which the check must reject.
			database.sql`INSERT INTO meeting_type (name, short_name, default_duration) VALUES ('Zero', 'ZR', interval '0')`,
		).rejects.toThrow(/meeting_type_default_duration/);
		await expect(
			// raw-sql: an agenda that is an object rather than a list.
			database.sql`INSERT INTO meeting_type (name, short_name, agenda_start) VALUES ('Object', 'OB', '{}')`,
		).rejects.toThrow(/meeting_type_json_shapes/);
	});

	it("reads the Temporal values it stores", async () => {
		const [type] = await db
			.insert(meetingType)
			.values({
				name: "Weekly",
				shortName: "WK",
				defaultStartTime: Temporal.PlainTime.from("18:30"),
				defaultDuration: Temporal.Duration.from("PT1H30M"),
				recurrence: {
					rrule: "FREQ=WEEKLY;BYDAY=MO",
					dtstart: "2026-12-07T18:30:00",
				},
			})
			.returning({ id: meetingType.id });
		const found = await db.query.meetingType.findFirst({
			where: { id: type!.id },
		});
		expect(found?.defaultStartTime?.toString()).toBe("18:30:00");
		expect(found?.defaultDuration?.toString()).toBe("PT1H30M");
		expect(found?.recurrence).toEqual({
			rrule: "FREQ=WEEKLY;BYDAY=MO",
			dtstart: "2026-12-07T18:30:00",
		});
	});
});

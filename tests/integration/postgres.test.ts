import { describe, expect, it } from "vitest";
import { useTestDatabase } from "../helpers/postgres.ts";

const db = await useTestDatabase();

describe("PostgreSQL test fixture", () => {
	it("connects to PostgreSQL 19 with a UTC session time zone", async () => {
		// raw-sql: reads server settings, which no query builder exposes.
		const [row] =
			await db.sql`SELECT current_setting('server_version_num')::int AS version, current_setting('TimeZone') AS zone`;
		expect(Math.floor(row!.version / 10000)).toBe(19);
		expect(row!.zone).toBe("UTC");
	});

	it("gives the file its own empty database", async () => {
		// raw-sql: inspects the catalog of the scratch database.
		const [row] =
			await db.sql`SELECT current_database() AS name, count(*)::int AS tables FROM pg_tables WHERE schemaname = 'public'`;
		expect(row!.name).toBe(db.env.DB_NAME);
		expect(row!.name).toMatch(/^tingbok_test_[0-9a-f]{12}$/);
		expect(row!.tables).toBe(0);
	});
});

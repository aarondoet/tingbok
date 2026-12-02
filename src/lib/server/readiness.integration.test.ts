import { afterAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "./config.ts";
import { connect } from "./db/client.ts";
import { migrateDatabase } from "./db/migrate.ts";
import { codeSchemaVersion } from "./db/schema-status.ts";
import { checkReadiness } from "./readiness.ts";

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const pool = connect(dbConnectionOptions(config.db), 2);
const unreachable = connect(
	dbConnectionOptions(configFor(database, { DB_PORT: "1" }).db),
	1,
);
afterAll(async () => {
	await pool.close();
	await unreachable.close();
});

const code = codeSchemaVersion();
const log = () => ({ warn: vi.fn() });

describe("checkReadiness", () => {
	it("is ready when the database answers and the schema is in range", async () => {
		expect(await checkReadiness(pool.db, code, log())).toEqual({
			status: "ready",
			checks: {
				database: { status: "ok" },
				schema: { status: "ok", version: code, compatibleFrom: 0, code },
			},
		});
	});

	it("is not ready for code whose migrations are not applied", async () => {
		expect(await checkReadiness(pool.db, code + 1, log())).toMatchObject({
			status: "not-ready",
			checks: {
				database: { status: "ok" },
				schema: { status: "fail", reason: "migrations-pending" },
			},
		});
	});

	it("is not ready for code that a contract migration left behind", async () => {
		// raw-sql: what a later contract migration does to the compatibility record.
		await database.sql`UPDATE schema_version SET compatible_from = ${code + 1}`;
		expect(await checkReadiness(pool.db, code, log())).toMatchObject({
			status: "not-ready",
			checks: { schema: { status: "fail", reason: "code-too-old" } },
		});
		// raw-sql: restores the record.
		await database.sql`UPDATE schema_version SET compatible_from = 0`;
	});

	it("is not ready, and logs why, when the database does not answer", async () => {
		const warnings = log();
		const readiness = await checkReadiness(unreachable.db, code, warnings);
		expect(readiness).toEqual({
			status: "not-ready",
			checks: { database: { status: "fail" }, schema: { status: "unknown" } },
		});
		expect(warnings.warn).toHaveBeenCalledWith(
			{ err: expect.any(Error) },
			"Readiness: the database does not answer",
		);
		expect(JSON.stringify(readiness)).not.toContain(database.env.DB_PASSWORD);
	});
});

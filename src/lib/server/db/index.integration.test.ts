import { drizzle } from "drizzle-orm/postgres-js";
import type { SQL } from "drizzle-orm";
import { PgDialect, pgTable, text } from "drizzle-orm/pg-core";
import { afterAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { id } from "./columns.ts";
import { instanceSetting } from "./schema/index.ts";
import {
	codeVersion,
	db,
	startDatabase,
	stopDatabase,
	transaction,
} from "./index.ts";
import { codeSchemaVersion, schemaStatus } from "./schema-status.ts";

const database = await useTestDatabase();
const empty = await useTestDatabase();
afterAll(stopDatabase);

const log = () => ({ info: vi.fn(), fatal: vi.fn() });
const exit = (() => {
	throw new Error("exit");
}) as (code: number) => never;

describe("before startDatabase", () => {
	it("refuses to hand out a pool", () => {
		expect(() => db()).toThrow("before startDatabase()");
		expect(() => codeVersion()).toThrow("before startDatabase()");
	});
});

describe("startDatabase", () => {
	it("migrates, logs the result and opens the pool", async () => {
		const first = log();
		await startDatabase(configFor(database), { log: first, exit });
		expect(first.info).toHaveBeenCalledWith(
			{ applied: codeSchemaVersion(), schemaVersion: codeSchemaVersion() },
			`Applied ${codeSchemaVersion()} migration(s); database schema version ${codeSchemaVersion()}`,
		);
		expect(codeVersion()).toBe(codeSchemaVersion());
		expect(await db().query.instanceSetting.findMany()).toEqual([]);

		const again = log();
		await startDatabase(configFor(database), { log: again, exit });
		expect(again.info).toHaveBeenCalledWith(
			{ applied: 0, schemaVersion: codeSchemaVersion() },
			`Database schema is up to date (version ${codeSchemaVersion()})`,
		);
	});

	it("runs a transaction on the pool: committed on success, rolled back on failure", async () => {
		await transaction((tx) =>
			tx.insert(instanceSetting).values({ key: "kept", value: 1 }),
		);
		await expect(
			transaction(async (tx) => {
				await tx.insert(instanceSetting).values({ key: "dropped", value: 2 });
				throw new Error("later step failed");
			}),
		).rejects.toThrow("later step failed");
		const keys = (await db().query.instanceSetting.findMany()).map(
			(row) => row.key,
		);
		expect(keys).toEqual(["kept"]);
	});

	it("logs the reason and exits with 1 when it cannot migrate", async () => {
		const failed = log();
		const codes: number[] = [];
		await startDatabase(configFor(database, { DB_PORT: "1" }), {
			log: failed,
			exit: ((code: number) => {
				codes.push(code);
			}) as (code: number) => never,
		});
		expect(codes).toEqual([1]);
		expect(failed.fatal).toHaveBeenCalledWith(
			{ err: expect.any(Error) },
			expect.stringContaining("Could not migrate the database"),
		);
		expect(JSON.stringify(failed.fatal.mock.calls)).not.toContain(
			database.env.DB_PASSWORD,
		);
	});

	it("closes the pool when stopped, and stopping twice is harmless", async () => {
		await stopDatabase();
		await stopDatabase();
		expect(() => db()).toThrow("before startDatabase()");
		await startDatabase(configFor(database), { log: log(), exit });
	});
});

describe("schemaStatus", () => {
	it("is in range for the code that migrated", async () => {
		const code = codeSchemaVersion();
		expect(await schemaStatus(db(), code)).toEqual({
			ok: true,
			version: code,
			compatibleFrom: 0,
			code,
		});
	});

	it("reports pending migrations for newer code", async () => {
		const code = codeSchemaVersion() + 1;
		expect(await schemaStatus(db(), code)).toMatchObject({
			ok: false,
			reason: "migrations-pending",
			version: code - 1,
		});
	});

	it("reports code that a contract migration left behind", async () => {
		// raw-sql: what a contract migration does to the compatibility record.
		await database.sql`UPDATE schema_version SET compatible_from = ${codeSchemaVersion() + 1}`;
		expect(await schemaStatus(db(), codeSchemaVersion())).toMatchObject({
			ok: false,
			reason: "code-too-old",
			compatibleFrom: codeSchemaVersion() + 1,
		});
		// raw-sql: restores the record for the other tests.
		await database.sql`UPDATE schema_version SET compatible_from = 0`;
	});

	it("counts an empty database as version 0", async () => {
		const unmigrated = drizzle({ client: empty.sql }) as unknown as ReturnType<
			typeof db
		>;
		expect(await schemaStatus(unmigrated, 1)).toEqual({
			ok: false,
			reason: "migrations-pending",
			version: 0,
			compatibleFrom: 0,
			code: 1,
		});
	});
});

describe("id()", () => {
	it("is a primary key that defaults to the database's uuidv7()", async () => {
		const thing = pgTable("thing", { id: id(), name: text("name") });
		expect(new PgDialect().sqlToQuery(thing.id.default as SQL).sql).toBe(
			"uuidv7()",
		);
		// raw-sql: a throwaway table with that default, to see what the database generates.
		await database.sql`CREATE TABLE thing (id uuid PRIMARY KEY DEFAULT uuidv7(), name text)`;
		const rows = await db()
			.insert(thing)
			.values([{ name: "a" }, { name: "b" }])
			.returning();
		for (const row of rows) {
			expect(row.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab]/);
		}
		expect(thing.id.primary).toBe(true);
		expect(thing.id.hasDefault).toBe(true);
	});
});

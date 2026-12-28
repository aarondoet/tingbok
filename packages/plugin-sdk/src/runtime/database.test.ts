import { describe, expect, it, vi } from "vitest";
import type { PluginId } from "../plugin/id.ts";
import {
	type PluginDb,
	PluginDatabaseError,
	provisionPluginSchema,
	sqlstateOf,
} from "./database.ts";

const id = "fixture:role" as PluginId;
const options = {
	id,
	password: "pw",
	folder: undefined,
	migratorUser: "migrator",
	appUser: "migrator",
};

/**
 * A stand-in for the migrating connection. The role does not exist yet, and the statements that
 * change it (`CREATE ROLE`, `ALTER ROLE`) throw what `fail` returns for their attempt, if anything.
 */
function fakeDb(
	fail: (statement: "create" | "alter", attempt: number) => unknown,
	{ exists = false }: { exists?: boolean } = {},
) {
	const attempts = { create: 0, alter: 0 };
	const execute = vi.fn(async (query: unknown) => {
		const text = JSON.stringify(query);
		if (text.includes("CREATE ROLE") || text.includes("ALTER ROLE")) {
			const statement = text.includes("CREATE ROLE") ? "create" : "alter";
			attempts[statement] += 1;
			const error = fail(statement, attempts[statement]);
			if (error !== undefined) throw error;
			return [];
		}
		// The role is not in the catalogue; no migration is recorded.
		if (text.includes("pg_roles")) return exists ? [{ "?column?": 1 }] : [];
		if (text.includes("to_regclass")) return [{ known: false }];
		return [];
	});
	return { db: { execute } as unknown as PluginDb, attempts };
}

/** An error the way the driver reports it, wrapped as Drizzle wraps it. */
function wrapped(code: string) {
	return Object.assign(new Error("Failed query"), {
		cause: Object.assign(new Error("database error"), { code }),
	});
}

describe("the plugin role's provisioning under a race", () => {
	it("creates a role whose creation lost a race to another database on the next attempt", async () => {
		const { db, attempts } = fakeDb((statement, attempt) =>
			statement === "create" && attempt === 1 ? wrapped("XX000") : undefined,
		);
		await expect(provisionPluginSchema(db, options)).resolves.toEqual({
			applied: 0,
			version: 0,
		});
		expect(attempts).toEqual({ create: 2, alter: 1 });
	});

	it("sets the password again when its update lost a race", async () => {
		const { db, attempts } = fakeDb((statement, attempt) =>
			statement === "alter" && attempt === 1 ? wrapped("XX000") : undefined,
		);
		await provisionPluginSchema(db, options);
		expect(attempts.alter).toBe(2);
	});

	it("does not create a role that already exists, and only sets its password", async () => {
		const { db, attempts } = fakeDb(() => undefined, { exists: true });
		await provisionPluginSchema(db, options);
		expect(attempts).toEqual({ create: 0, alter: 1 });
	});

	it("gives up after twelve attempts, with the database's error", async () => {
		const { db, attempts } = fakeDb(() => wrapped("23505"));
		await expect(provisionPluginSchema(db, options)).rejects.toBeInstanceOf(
			Error,
		);
		expect(attempts.create).toBe(12);
	});

	it("throws any other database error at once", async () => {
		const { db, attempts } = fakeDb(() => wrapped("42501"));
		await expect(provisionPluginSchema(db, options)).rejects.toThrow(
			"Failed query",
		);
		expect(attempts.create).toBe(1);
	});

	it("throws an error without a SQLSTATE at once, as any other error", async () => {
		const { db, attempts } = fakeDb(() => new Error("connection reset"));
		await expect(provisionPluginSchema(db, options)).rejects.toThrow(
			"connection reset",
		);
		expect(attempts.create).toBe(1);
	});

	it("reports a provisioning whose migrations cannot run as a database error", async () => {
		const { db } = fakeDb(() => undefined);
		await expect(
			provisionPluginSchema(db, {
				...options,
				folder: "/nonexistent/migrations",
			}),
		).rejects.toBeInstanceOf(PluginDatabaseError);
	});
});

describe("sqlstateOf", () => {
	it("reads the code of the error or of its nearest cause that has one", () => {
		expect(sqlstateOf(wrapped("42501"))).toBe("42501");
		expect(sqlstateOf(Object.assign(new Error("x"), { code: "23505" }))).toBe(
			"23505",
		);
	});

	it("has no code for a value that is not an error object", () => {
		expect(sqlstateOf("plain text")).toBeUndefined();
		expect(sqlstateOf(null)).toBeUndefined();
		expect(sqlstateOf(new Error("no code"))).toBeUndefined();
	});
});

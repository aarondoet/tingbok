import { afterAll, describe, expect, it } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";

// The sign-in event is recorded by the session's insert, in its transaction (ADR 0033).
const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { close } = connect(dbConnectionOptions(config.db), 2);
afterAll(close);

describe("the sign-in event", () => {
	it("is recorded with the session, as core:auth.login, for the dispatcher", async () => {
		// raw-sql: a user and a session as better-auth writes them.
		const [user] = await database.sql`
			INSERT INTO "user" (name, email, locale) VALUES ('Ida', 'ida@example.org', 'de')
			RETURNING id`;
		const [session] = await database.sql`
			INSERT INTO session (user_id, token, expires_at)
			VALUES (${user!.id}, 'tok-login', now() + interval '1 day')
			RETURNING id`;
		// raw-sql: the outbox row the trigger wrote.
		const [event] = await database.sql`
			SELECT name, payload, dispatched_at FROM event_outbox
			WHERE payload->>'sessionId' = ${session!.id}`;
		expect(event).toMatchObject({
			name: "core:auth.login",
			payload: { userId: user!.id, sessionId: session!.id },
			dispatched_at: null,
		});
	});

	it("is rolled back with the session", async () => {
		// raw-sql: a session insert that fails after the trigger ran, in a transaction.
		const [user] = await database.sql`
			INSERT INTO "user" (name, email, locale) VALUES ('Max', 'max@example.org', 'en')
			RETURNING id`;
		await expect(
			database.sql.begin(async (tx) => {
				await tx`INSERT INTO session (user_id, token, expires_at)
					VALUES (${user!.id}, 'tok-rolled-back', now() + interval '1 day')`;
				throw new Error("the sign-in is abandoned");
			}),
		).rejects.toThrow("the sign-in is abandoned");
		const rows = await database.sql`
			SELECT 1 FROM event_outbox WHERE payload->>'userId' = ${user!.id}`;
		expect(rows).toHaveLength(0);
	});
});

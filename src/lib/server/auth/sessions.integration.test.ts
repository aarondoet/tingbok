import { afterAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { logger } from "../log.ts";
import {
	endOtherSessions,
	listSessions,
	loggedSessionEvents,
} from "./sessions.ts";

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 2);
afterAll(close);

const FIREFOX =
	"Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0";
const now = Temporal.Instant.from("2026-12-03T12:00:00Z");

// raw-sql: two users with sessions, as better-auth writes them.
const [ida, max] = await database.sql`
	INSERT INTO "user" (name, email, locale) VALUES
		('Ida', 'ida@example.org', 'de'), ('Max', 'max@example.org', 'en')
	RETURNING id`;
const addSession = async (
	userId: string,
	token: string,
	createdAt: string,
	expiresAt: string,
	userAgent: string | null = null,
	ipAddress: string | null = null,
) => {
	// raw-sql: one session row.
	const [row] = await database.sql`
		INSERT INTO session (user_id, token, created_at, expires_at, user_agent, ip_address)
		VALUES (${userId}, ${token}, ${createdAt}, ${expiresAt}, ${userAgent}, ${ipAddress})
		RETURNING id`;
	return row!.id as string;
};
const older = await addSession(
	ida!.id,
	"t-older",
	"2026-12-01T08:00:00Z",
	"2026-12-08T08:00:00Z",
	FIREFOX,
	"192.0.2.1",
);
const current = await addSession(
	ida!.id,
	"t-current",
	"2026-12-02T08:00:00Z",
	"2026-12-09T08:00:00Z",
);
const newer = await addSession(
	ida!.id,
	"t-newer",
	"2026-12-03T08:00:00Z",
	"2026-12-10T08:00:00Z",
	"curl/8.11.0",
);
await addSession(
	ida!.id,
	"t-expired",
	"2026-11-01T08:00:00Z",
	"2026-11-08T08:00:00Z",
);
const maxSession = await addSession(
	max!.id,
	"t-max",
	"2026-12-02T08:00:00Z",
	"2026-12-09T08:00:00Z",
);

describe("listSessions", () => {
	it("lists the user's unexpired sessions, the current one first, then the newest", async () => {
		expect(await listSessions(db, ida!.id, current, now)).toEqual([
			{
				id: current,
				current: true,
				browser: null,
				userAgent: null,
				ipAddress: null,
				startedAt: Temporal.Instant.from("2026-12-02T08:00:00Z"),
				expiresAt: Temporal.Instant.from("2026-12-09T08:00:00Z"),
			},
			expect.objectContaining({
				id: newer,
				current: false,
				browser: null,
				userAgent: "curl/8.11.0",
			}),
			expect.objectContaining({
				id: older,
				browser: { browser: "Firefox", system: "Linux" },
				userAgent: FIREFOX,
				ipAddress: "192.0.2.1",
			}),
		]);
	});

	it("never shows another user's sessions or a session token", async () => {
		const listed = await listSessions(db, max!.id, maxSession, now);
		expect(listed.map((s) => s.id)).toEqual([maxSession]);
		expect(JSON.stringify(listed)).not.toContain("t-max");
	});
});

describe("endOtherSessions", () => {
	it("ends every other session of the user in the caller's transaction and reports it", async () => {
		const otherSessionsEnded = vi.fn();
		const result = await db.transaction((tx) =>
			endOtherSessions(tx, ida!.id, current, { otherSessionsEnded }),
		);
		expect(result).toEqual({ ended: 3 });
		expect(otherSessionsEnded).toHaveBeenCalledExactlyOnceWith(
			expect.anything(),
			{
				userId: ida!.id,
				keptSessionId: current,
				endedSessionIds: expect.arrayContaining([older, newer]),
			},
		);
		// raw-sql: what is left of both users' sessions.
		const left = await database.sql`SELECT token FROM session ORDER BY token`;
		expect(left.map((row) => row.token)).toEqual(["t-current", "t-max"]);
	});

	it("ends nothing when the transaction rolls back", async () => {
		const extra = await addSession(
			ida!.id,
			"t-extra",
			"2026-12-03T09:00:00Z",
			"2026-12-10T09:00:00Z",
		);
		await expect(
			db.transaction(async (tx) => {
				await endOtherSessions(tx, ida!.id, current, {
					otherSessionsEnded: () => {
						throw new Error("could not record it");
					},
				});
			}),
		).rejects.toThrow("could not record it");
		expect(
			(await listSessions(db, ida!.id, current, now)).map((s) => s.id),
		).toContain(extra);
	});

	it("logs the event until the audit log records it", async () => {
		const info = vi.fn();
		await db.transaction((tx) =>
			endOtherSessions(tx, max!.id, maxSession, loggedSessionEvents({ info })),
		);
		expect(info).toHaveBeenCalledExactlyOnceWith(
			{
				hook: "session.ended-others",
				userId: max!.id,
				keptSessionId: maxSession,
				endedSessionIds: [],
			},
			"User signed out on their other browsers",
		);
		const spy = vi.spyOn(logger, "info").mockImplementation(() => {});
		await db.transaction((tx) => endOtherSessions(tx, max!.id, maxSession));
		expect(spy).toHaveBeenCalledOnce();
		spy.mockRestore();
	});
});

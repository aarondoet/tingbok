import { afterAll, describe, expect, it } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { eq } from "drizzle-orm";
import { auditLog } from "../db/schema/index.ts";
import { endOtherSessions, endSession, listSessions } from "./sessions.ts";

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
	const request = { ip: "192.0.2.9", userAgent: FIREFOX };

	it("ends every other session of the user in the caller's transaction and audits it", async () => {
		const result = await db.transaction((tx) =>
			endOtherSessions(tx, ida!.id, current, request, () => now),
		);
		expect(result).toEqual({ ended: 3 });
		// raw-sql: what is left of both users' sessions.
		const left = await database.sql`SELECT token FROM session ORDER BY token`;
		expect(left.map((row) => row.token)).toEqual(["t-current", "t-max"]);
		const entry = await db.query.auditLog.findFirst({
			where: { action: "core:session.ended-others" },
		});
		expect(entry).toMatchObject({
			at: now,
			actorKind: "user",
			actorId: ida!.id,
			targetKind: "user",
			targetId: ida!.id,
			ip: "192.0.2.9",
			userAgent: FIREFOX,
			metadata: {
				keptSessionId: current,
				endedSessionIds: expect.arrayContaining([older, newer]),
			},
		});
		expect(entry!.metadata.endedSessionIds).toHaveLength(3);
	});

	it("ends nothing and audits nothing when the transaction rolls back", async () => {
		const extra = await addSession(
			ida!.id,
			"t-extra",
			"2026-12-03T09:00:00Z",
			"2026-12-10T09:00:00Z",
		);
		const audited = () =>
			db.$count(auditLog, eq(auditLog.action, "core:session.ended-others"));
		const before = await audited();
		await expect(
			db.transaction(async (tx) => {
				await endOtherSessions(tx, ida!.id, current, request);
				throw new Error("the page failed");
			}),
		).rejects.toThrow("the page failed");
		expect(
			(await listSessions(db, ida!.id, current, now)).map((s) => s.id),
		).toContain(extra);
		expect(await audited()).toBe(before);
	});
});

describe("endSession", () => {
	it("ends the session and records the sign-out once", async () => {
		const session = await addSession(
			max!.id,
			"t-signout",
			"2026-12-03T09:00:00Z",
			"2026-12-10T09:00:00Z",
		);
		const request = { ip: "192.0.2.3" };
		expect(
			await db.transaction((tx) =>
				endSession(tx, max!.id, session, request, () => now),
			),
		).toBe(true);
		expect(
			await db.transaction((tx) => endSession(tx, max!.id, session, request)),
		).toBe(false);
		expect(
			await db.query.auditLog.findMany({
				where: { action: "core:auth.logout" },
				columns: { at: true, actorId: true, targetId: true, ip: true },
			}),
		).toEqual([
			{ at: now, actorId: max!.id, targetId: session, ip: "192.0.2.3" },
		]);
	});

	it("never ends another user's session", async () => {
		expect(
			await db.transaction((tx) => endSession(tx, ida!.id, maxSession, {})),
		).toBe(false);
		expect(
			(await listSessions(db, max!.id, maxSession, now)).map((s) => s.id),
		).toContain(maxSession);
	});
});

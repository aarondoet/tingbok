import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { MIGRATIONS_FOLDER } from "../db/schema-status.ts";
import {
	AUDIT_LOCK,
	GENESIS,
	PURGED_ACTION,
	purgeAudit,
	verifyAuditChain,
} from "./chain.ts";
import { appendAudit, type AuditEntry } from "./log.ts";
import { REDACTED } from "./redact.ts";

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
// Several connections, so concurrent appends really run in parallel.
const { db, close } = connect(dbConnectionOptions(config.db), 8);
afterAll(close);

const clock = new FakeClock("2026-01-05T09:00:00Z");
const entry = (action = "core:test.done"): AuditEntry => ({
	action,
	actor: { kind: "system" },
});

/** Runs `statements` with the audit guard switched off, as someone tampering with the table would. */
async function tamper(statements: string): Promise<void> {
	// raw-sql: DDL and a deliberate change that the guard would refuse.
	await database.sql.unsafe(`
		ALTER TABLE audit_log DISABLE TRIGGER audit_log_guard;
		${statements};
		ALTER TABLE audit_log ENABLE TRIGGER audit_log_guard;`);
}

const rows = () => db.query.auditLog.findMany({ orderBy: { seq: "asc" } });

beforeEach(async () => {
	await tamper("DELETE FROM audit_log");
	clock.set("2026-01-05T09:00:00Z");
});

describe("appendAudit", () => {
	it("links each entry to the one before, from the genesis hash", async () => {
		const first = await appendAudit(db, entry(), clock.now);
		const second = await db.transaction((tx) =>
			appendAudit(tx, entry("core:test.again"), clock.now),
		);
		const [a, b] = await rows();
		expect(a).toMatchObject({
			id: first.id,
			prevHash: GENESIS,
			hash: first.hash,
		});
		expect(b).toMatchObject({ id: second.id, prevHash: first.hash });
		expect(second.seq).toBeGreaterThan(first.seq);
		expect(first.hash).toMatch(/^[0-9a-f]{64}$/);
		expect(await verifyAuditChain(db)).toEqual({ ok: true, checked: 2 });
	});

	it("writes the entry's details, redacting secrets and dropping an invalid address", async () => {
		await appendAudit(
			db,
			{
				action: "core:settings.changed",
				actor: { kind: "user", id: "u1" },
				target: { kind: "plugin", id: "builtin:calendar" },
				metadata: { url: "https://cal.example.org", password: "hunter2" },
				request: { ip: "192.0.2.1", userAgent: "Firefox", requestId: "r1" },
			},
			clock.now,
		);
		await appendAudit(
			db,
			{ ...entry(), request: { ip: "unknown", userAgent: "" } },
			clock.now,
		);
		const [written, anonymous] = await rows();
		expect(written).toMatchObject({
			at: clock.now(),
			actorKind: "user",
			actorId: "u1",
			action: "core:settings.changed",
			targetKind: "plugin",
			targetId: "builtin:calendar",
			metadata: { url: "https://cal.example.org", password: REDACTED },
			ip: "192.0.2.1",
			userAgent: "Firefox",
			requestId: "r1",
		});
		expect(anonymous).toMatchObject({
			actorId: null,
			targetKind: null,
			ip: null,
			userAgent: null,
			metadata: {},
		});
	});

	it("ignores the chain columns an insert gives", async () => {
		// raw-sql: an insert that tries to set the chain itself.
		await database.sql`
			INSERT INTO audit_log (actor_kind, action, seq, prev_hash, hash)
			VALUES ('system', 'core:test.forged', 999, 'forged', 'forged')`;
		const [row] = await rows();
		expect(row).toMatchObject({ prevHash: GENESIS });
		expect(row!.hash).not.toBe("forged");
		expect(row!.seq).not.toBe(999);
		expect(await verifyAuditChain(db)).toEqual({ ok: true, checked: 1 });
	});

	it("writes nothing when the transaction rolls back", async () => {
		await expect(
			db.transaction(async (tx) => {
				await appendAudit(tx, entry(), clock.now);
				throw new Error("the audited change failed");
			}),
		).rejects.toThrow("the audited change failed");
		expect(await rows()).toEqual([]);
	});

	it("keeps one linear chain under concurrent appends", async () => {
		await Promise.all(
			Array.from({ length: 40 }, (_, i) =>
				db.transaction(async (tx) => {
					await appendAudit(tx, entry(`core:test.n${i}`), clock.now);
					await appendAudit(tx, entry(`core:test.m${i}`), clock.now);
				}),
			),
		);
		expect(await verifyAuditChain(db)).toEqual({ ok: true, checked: 80 });
	});

	it("refuses to append in a REPEATABLE READ transaction", async () => {
		await expect(
			db.transaction((tx) => appendAudit(tx, entry(), clock.now), {
				isolationLevel: "repeatable read",
			}),
		).rejects.toMatchObject({ cause: { message: /READ COMMITTED/ } });
	});

	it("rejects an action without a namespace or an unknown actor kind", async () => {
		await expect(appendAudit(db, entry("login"), clock.now)).rejects.toThrow();
		await expect(
			appendAudit(
				db,
				{ action: "core:x", actor: { kind: "robot" as "system" } },
				clock.now,
			),
		).rejects.toThrow();
	});

	it("takes the lock the code names", () => {
		const folder = readdirSync(MIGRATIONS_FOLDER).find((name) =>
			name.endsWith("_audit-triggers"),
		)!;
		expect(
			readFileSync(join(MIGRATIONS_FOLDER, folder, "migration.sql"), "utf8"),
		).toContain(`pg_advisory_xact_lock(${AUDIT_LOCK})`);
	});
});

describe("the guard", () => {
	it("refuses UPDATE and TRUNCATE to everyone, also to the table's owner", async () => {
		await appendAudit(db, entry(), clock.now);
		// raw-sql: deliberate changes the guard must refuse.
		await expect(
			database.sql`UPDATE audit_log SET action = 'core:test.other'`,
		).rejects.toThrow(/append-only: UPDATE/);
		await expect(database.sql`TRUNCATE audit_log`).rejects.toThrow(
			/append-only: TRUNCATE/,
		);
	});

	it("allows DELETE only to the purge login", async () => {
		await appendAudit(db, entry(), clock.now);
		// raw-sql: the purge login is recorded by the migration run (here: DB_USER, the only login).
		expect(await database.sql`SELECT login FROM audit_purge_login`).toEqual([
			{ login: database.env.DB_USER },
		]);
		await tamper(`UPDATE audit_purge_login SET login = 'someone_else'`);
		// raw-sql: a deliberate delete the guard must refuse.
		await expect(database.sql`DELETE FROM audit_log`).rejects.toThrow(
			/append-only: DELETE/,
		);
		await migrateDatabase(config.db);
		// raw-sql: allowed again once the migration run recorded the purge login.
		await database.sql`DELETE FROM audit_log`;
	});
});

describe("the sign-in entry", () => {
	it("is written with every new session, in its transaction", async () => {
		// raw-sql: a user, as better-auth writes it.
		const [user] = await database.sql`
			INSERT INTO "user" (name, email, locale) VALUES ('Ida', 'ida@example.org', 'de')
			RETURNING id`;
		// raw-sql: sessions as better-auth inserts them at sign-in.
		const [session] = await database.sql`
			INSERT INTO session (user_id, token, created_at, expires_at, user_agent, ip_address)
			VALUES (${user!.id}, 't1', '2026-12-03T10:00:00Z', '2026-12-10T10:00:00Z', 'Firefox', '198.51.100.4')
			RETURNING id`;
		await database.sql`
			INSERT INTO session (user_id, token, created_at, expires_at, user_agent, ip_address)
			VALUES (${user!.id}, 't2', '2026-12-03T11:00:00Z', '2026-12-10T11:00:00Z', '', 'not an address')`;
		await expect(
			database.sql.begin(async (tx) => {
				await tx`
					INSERT INTO session (user_id, token, created_at, expires_at)
					VALUES (${user!.id}, 't3', '2026-12-03T12:00:00Z', '2026-12-10T12:00:00Z')`;
				throw new Error("rolled back");
			}),
		).rejects.toThrow("rolled back");
		const [login, second] = await rows();
		expect(login).toMatchObject({
			at: Temporal.Instant.from("2026-12-03T10:00:00Z"),
			actorKind: "user",
			actorId: user!.id,
			action: "core:auth.login",
			targetKind: "session",
			targetId: session!.id,
			ip: "198.51.100.4",
			userAgent: "Firefox",
		});
		expect(second).toMatchObject({ ip: null, userAgent: null });
		expect(await rows()).toHaveLength(2);
		expect(await verifyAuditChain(db)).toEqual({ ok: true, checked: 2 });
	});
});

describe("verifyAuditChain", () => {
	const five = async () => {
		for (let i = 0; i < 5; i++) {
			await appendAudit(db, entry(`core:test.n${i}`), clock.now);
			clock.advance({ hours: 1 });
		}
		return rows();
	};

	it("passes an empty log and checks in batches", async () => {
		expect(await verifyAuditChain(db)).toEqual({ ok: true, checked: 0 });
		await five();
		expect(await verifyAuditChain(db, { batchSize: 2 })).toEqual({
			ok: true,
			checked: 5,
		});
	});

	it("detects a changed entry", async () => {
		const [, , third] = await five();
		await tamper(
			`UPDATE audit_log SET metadata = '{"note":"edited"}' WHERE seq = ${third!.seq}`,
		);
		expect(await verifyAuditChain(db, { batchSize: 2 })).toEqual({
			ok: false,
			checked: 2,
			failure: { seq: third!.seq, id: third!.id, reason: "hash" },
		});
	});

	it("detects an entry that was changed and given a matching hash", async () => {
		const [, second, third] = await five();
		await tamper(`
			UPDATE audit_log SET actor_id = 'someone' WHERE seq = ${second!.seq};
			UPDATE audit_log SET hash = audit_row_hash(seq, id, at, actor_kind, actor_id, action,
				target_kind, target_id, metadata, ip, user_agent, request_id, prev_hash)
			WHERE seq = ${second!.seq}`);
		expect(await verifyAuditChain(db)).toMatchObject({
			ok: false,
			failure: { seq: third!.seq, reason: "link" },
		});
	});

	it("detects a removed entry", async () => {
		const [, second, third] = await five();
		await tamper(`DELETE FROM audit_log WHERE seq = ${second!.seq}`);
		expect(await verifyAuditChain(db)).toEqual({
			ok: false,
			checked: 1,
			failure: { seq: third!.seq, id: third!.id, reason: "link" },
		});
	});

	it("detects entries removed from the start without a purge", async () => {
		const [first, second] = await five();
		await tamper(`DELETE FROM audit_log WHERE seq = ${first!.seq}`);
		expect(await verifyAuditChain(db)).toEqual({
			ok: false,
			checked: 0,
			failure: { seq: second!.seq, id: second!.id, reason: "anchor" },
		});
	});
});

describe("purgeAudit", () => {
	const actor = { kind: "system", id: "cli" } as const;
	const five = async () => {
		for (let i = 0; i < 5; i++) {
			await appendAudit(db, entry(`core:test.n${i}`), clock.now);
			clock.advance({ hours: 24 });
		}
		return rows();
	};

	it("removes the entries before the cutoff and records where the chain starts", async () => {
		const [, , third] = await five();
		const result = await purgeAudit(db, {
			before: third!.at,
			actor,
			clock: clock.now,
		});
		expect(result).toEqual({ deleted: 2, anchor: third!.prevHash });
		const remaining = await rows();
		expect(remaining.map((row) => row.action)).toEqual([
			"core:test.n2",
			"core:test.n3",
			"core:test.n4",
			PURGED_ACTION,
		]);
		expect(remaining.at(-1)).toMatchObject({
			at: clock.now(),
			actorKind: "system",
			actorId: "cli",
			metadata: {
				before: third!.at.toString(),
				deleted: 2,
				anchor: third!.prevHash,
			},
		});
		expect(await verifyAuditChain(db)).toEqual({ ok: true, checked: 4 });
	});

	it("still detects entries removed from the start after a purge", async () => {
		const [, , third, fourth] = await five();
		await purgeAudit(db, { before: third!.at, actor, clock: clock.now });
		await tamper(`DELETE FROM audit_log WHERE seq = ${third!.seq}`);
		expect(await verifyAuditChain(db)).toMatchObject({
			ok: false,
			failure: { seq: fourth!.seq, reason: "anchor" },
		});
	});

	it("never removes an entry newer than the cutoff, even one written out of time order", async () => {
		await appendAudit(db, entry("core:test.old"), clock.now);
		clock.advance({ hours: 240 });
		await appendAudit(db, entry("core:test.new"), clock.now);
		clock.set("2026-01-06T09:00:00Z");
		await appendAudit(db, entry("core:test.late"), clock.now);
		clock.set("2026-02-01T00:00:00Z");
		expect(
			await purgeAudit(db, {
				before: Temporal.Instant.from("2026-01-10T00:00:00Z"),
				actor,
				clock: clock.now,
			}),
		).toMatchObject({ deleted: 1 });
		expect((await rows()).map((row) => row.action)).toEqual([
			"core:test.new",
			"core:test.late",
			PURGED_ACTION,
		]);
	});

	it("removes nothing when nothing is old enough, and keeps the newest entry when all are", async () => {
		const [first] = await five();
		expect(
			await purgeAudit(db, { before: first!.at, actor, clock: clock.now }),
		).toEqual({ deleted: 0, anchor: GENESIS });
		const newest = (await rows()).at(-1)!;
		expect(newest.action).toBe(PURGED_ACTION);
		expect(
			await purgeAudit(db, {
				before: clock.now().add({ hours: 1 }),
				actor,
				clock: clock.now,
			}),
		).toEqual({ deleted: 5, anchor: newest.prevHash });
		expect((await rows()).map((row) => row.id)).toEqual([
			newest.id,
			expect.any(String),
		]);
		expect(await verifyAuditChain(db)).toEqual({ ok: true, checked: 2 });
		await appendAudit(db, entry(), clock.now);
		expect(await verifyAuditChain(db)).toEqual({ ok: true, checked: 3 });
	});

	it("starts an empty log at the genesis hash", async () => {
		expect(
			await purgeAudit(db, { before: clock.now(), actor, clock: clock.now }),
		).toEqual({ deleted: 0, anchor: GENESIS });
		expect(await verifyAuditChain(db)).toEqual({ ok: true, checked: 1 });
	});
});

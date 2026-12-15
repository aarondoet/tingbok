import { afterAll, describe, expect, it } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import {
	createApiKey,
	KEY_REQUESTS_PER_MINUTE,
	listApiKeys,
	revokeApiKey,
	verifyApiKey,
} from "./service.ts";

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 2);
afterAll(close);

const T0 = Temporal.Instant.from("2026-12-15T10:00:00Z");
const clockAt = (instant: Temporal.Instant) => () => instant;
const request = { ip: "192.0.2.7", userAgent: "test-agent" };

// raw-sql: an administrator, as better-auth writes the user row.
const [admin] = await database.sql`
	INSERT INTO "user" (name, email, locale) VALUES ('Ada', 'ada@example.org', 'en')
	RETURNING id`;
const adminId = admin!.id as string;

/** The audit entries of one action, oldest first. */
async function auditOf(action: string) {
	return db.query.auditLog.findMany({
		where: { action },
		orderBy: { seq: "asc" },
	});
}

describe("creating keys", () => {
	it("stores the hash and the scopes, returns the secret once, and audits without the secret", async () => {
		const created = await db.transaction((tx) =>
			createApiKey(
				tx,
				{
					name: "Printer bridge",
					scopes: ["core:protocol.read", "core:protocol.edit"],
					expiresAt: null,
					userId: adminId,
					request,
				},
				clockAt(T0),
			),
		);
		expect(created.secret.startsWith("tbk_")).toBe(true);
		const row = await db.query.apiKey.findFirst({
			where: { id: created.id },
		});
		expect(row).toMatchObject({
			name: "Printer bridge",
			start: created.secret.slice(0, 12),
			scopes: ["core:protocol.read", "core:protocol.edit"],
			createdById: adminId,
			expiresAt: null,
			revokedAt: null,
			lastUsedAt: null,
		});
		// The stored hash is not the secret.
		expect(row!.keyHash).not.toContain(created.secret);
		const [entry] = await auditOf("core:token.created");
		expect(entry).toMatchObject({
			actorKind: "user",
			actorId: adminId,
			targetKind: "token",
			targetId: created.id,
		});
		expect(JSON.stringify(entry!.metadata)).not.toContain(created.secret);
	});

	it("is refused by the database without any scope", async () => {
		// raw-sql: the check constraint is the invariant under test.
		await expect(
			database.sql`
				INSERT INTO api_key (name, start, key_hash, scopes)
				VALUES ('empty', 'tbk_x', 'hash-empty', ARRAY[]::text[])`,
		).rejects.toThrow(/api_key_scopes_not_empty/);
	});
});

describe("listing keys", () => {
	it("shows every key newest first, with its status at the given time", async () => {
		const expiring = await db.transaction((tx) =>
			createApiKey(
				tx,
				{
					name: "Expiring",
					scopes: ["core:protocol.read"],
					expiresAt: T0.add({ hours: 1 }),
					userId: adminId,
					request,
				},
				clockAt(T0.add({ minutes: 1 })),
			),
		);
		const list = await listApiKeys(db, clockAt(T0.add({ hours: 2 })));
		const expired = list.find((key) => key.id === expiring.id)!;
		expect(expired.status).toBe("expired");
		expect(expired.expiresAt!.toString()).toBe("2026-12-15T11:00:00Z");
		expect(list.find((key) => key.name === "Printer bridge")!.status).toBe(
			"active",
		);
		expect(list[0]!.name).toBe("Expiring");
	});
});

describe("revoking keys", () => {
	it("revokes once, audits once, and never writes again", async () => {
		const [target] = await db.query.apiKey.findMany({
			where: { name: "Printer bridge" },
		});
		const first = await db.transaction((tx) =>
			revokeApiKey(
				tx,
				{ keyId: target!.id, userId: adminId, request },
				clockAt(T0.add({ minutes: 5 })),
			),
		);
		const second = await db.transaction((tx) =>
			revokeApiKey(
				tx,
				{ keyId: target!.id, userId: adminId, request },
				clockAt(T0.add({ minutes: 6 })),
			),
		);
		expect(first).toBe(true);
		expect(second).toBe(false);
		expect(
			(await db.query.apiKey.findFirst({
				where: { id: target!.id },
			}))!.revokedAt!.toString(),
		).toBe("2026-12-15T10:05:00Z");
		expect(await auditOf("core:token.revoked")).toHaveLength(1);
	});
});

describe("verifying a secret", () => {
	it("admits an active key as a system actor with its scopes, and records the use", async () => {
		const created = await db.transaction((tx) =>
			createApiKey(
				tx,
				{
					name: "Reader",
					scopes: ["core:protocol.read"],
					expiresAt: null,
					userId: adminId,
					request,
				},
				clockAt(T0),
			),
		);
		const actor = await verifyApiKey(
			db,
			created.secret,
			request,
			clockAt(T0.add({ minutes: 1 })),
		);
		expect(actor).toEqual({
			kind: "accepted",
			actor: {
				kind: "token",
				id: created.id,
				scopes: new Set(["core:protocol.read"]),
			},
		});
		const row = await db.query.apiKey.findFirst({
			where: { id: created.id },
		});
		expect(row!.lastUsedAt!.toString()).toBe("2026-12-15T10:01:00Z");
		const uses = (await auditOf("core:token.used")).filter(
			(entry) => entry.targetId === created.id,
		);
		expect(uses).toHaveLength(1);
		expect(uses[0]).toMatchObject({ actorKind: "token", actorId: created.id });
	});

	it("refuses an unknown secret, a revoked key and an expired key, and writes nothing for them", async () => {
		const before = (await auditOf("core:token.used")).length;
		expect(
			await verifyApiKey(db, "tbk_unknown-secret", request, clockAt(T0)),
		).toEqual({ kind: "refused" });

		const revoked = await db.transaction((tx) =>
			createApiKey(
				tx,
				{
					name: "Revoked",
					scopes: ["core:protocol.read"],
					expiresAt: null,
					userId: adminId,
					request,
				},
				clockAt(T0),
			),
		);
		await db.transaction((tx) =>
			revokeApiKey(
				tx,
				{ keyId: revoked.id, userId: adminId, request },
				clockAt(T0),
			),
		);
		expect(
			await verifyApiKey(db, revoked.secret, request, clockAt(T0)),
		).toEqual({ kind: "refused" });

		const expired = await db.transaction((tx) =>
			createApiKey(
				tx,
				{
					name: "Expired",
					scopes: ["core:protocol.read"],
					expiresAt: T0.add({ minutes: 1 }),
					userId: adminId,
					request,
				},
				clockAt(T0),
			),
		);
		expect(
			await verifyApiKey(
				db,
				expired.secret,
				request,
				clockAt(T0.add({ minutes: 1 })),
			),
		).toEqual({ kind: "refused" });
		// The expired key is kept (it is listed as expired), not deleted.
		expect(
			await db.query.apiKey.findFirst({ where: { id: expired.id } }),
		).toBeDefined();
		expect((await auditOf("core:token.used")).length).toBe(before);
	});

	it("refuses a key that is revoked between the lookup and the use", async () => {
		const created = await db.transaction((tx) =>
			createApiKey(
				tx,
				{
					name: "Racing",
					scopes: ["core:protocol.read"],
					expiresAt: null,
					userId: adminId,
					request,
				},
				clockAt(T0),
			),
		);
		// The lookup sees the key active; an admin revokes it before the use is written.
		const racing = {
			insert: db.insert.bind(db),
			query: {
				apiKey: {
					findFirst: async (
						args: Parameters<typeof db.query.apiKey.findFirst>[0],
					) => {
						const row = await db.query.apiKey.findFirst(args);
						await db.transaction((tx) =>
							revokeApiKey(
								tx,
								{ keyId: created.id, userId: adminId, request },
								clockAt(T0),
							),
						);
						return row;
					},
				},
			},
			transaction: db.transaction.bind(db),
		} as unknown as Parameters<typeof verifyApiKey>[0];
		expect(
			await verifyApiKey(racing, created.secret, request, clockAt(T0)),
		).toEqual({ kind: "refused" });
		const audit = (await auditOf("core:token.used")).filter(
			(entry) => entry.targetId === created.id,
		);
		expect(audit).toHaveLength(0);
	});
	it("lets a key make its requests per minute, refuses the rest until its window ends, and leaves other keys alone", async () => {
		const busy = await db.transaction((tx) =>
			createApiKey(
				tx,
				{
					name: "Busy",
					scopes: ["core:protocol.read"],
					expiresAt: null,
					userId: adminId,
					request,
				},
				clockAt(T0),
			),
		);
		const other = await db.transaction((tx) =>
			createApiKey(
				tx,
				{
					name: "Other",
					scopes: ["core:protocol.read"],
					expiresAt: null,
					userId: adminId,
					request,
				},
				clockAt(T0),
			),
		);
		// T0 starts a window, so the window ends a minute later.
		for (let i = 0; i < KEY_REQUESTS_PER_MINUTE; i++) {
			expect(
				(await verifyApiKey(db, busy.secret, request, clockAt(T0))).kind,
			).toBe("accepted");
		}
		expect(await verifyApiKey(db, busy.secret, request, clockAt(T0))).toEqual({
			kind: "limited",
			retryAfterSeconds: 60,
		});
		// The limit is per key: another key is accepted in the same window.
		expect(
			(await verifyApiKey(db, other.secret, request, clockAt(T0))).kind,
		).toBe("accepted");
		// The next window starts the count again.
		expect(
			(
				await verifyApiKey(
					db,
					busy.secret,
					request,
					clockAt(T0.add({ minutes: 1 })),
				)
			).kind,
		).toBe("accepted");
		// Only accepted requests are uses: the refused one is not audited.
		const uses = (await auditOf("core:token.used")).filter(
			(entry) => entry.targetId === busy.id,
		);
		expect(uses).toHaveLength(KEY_REQUESTS_PER_MINUTE + 1);
	});
});

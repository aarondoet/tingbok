import { afterAll, describe, expect, it } from "vitest";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { verifyAuditChain } from "./chain.ts";
import {
	auditAccessListsChanged,
	auditConfirmation,
	auditLoginFailed,
} from "./core.ts";

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 2);
afterAll(close);
const clock = new FakeClock("2026-12-03T12:00:00Z");

const latest = () => db.query.auditLog.findFirst({ orderBy: { seq: "desc" } });

describe("auditLoginFailed", () => {
	it("records an anonymous failed sign-in with its reason and address", async () => {
		await auditLoginFailed(
			db,
			{
				reason: "access_denied",
				request: { ip: "203.0.113.9", userAgent: "Firefox" },
			},
			clock.now,
		);
		expect(await latest()).toMatchObject({
			at: clock.now(),
			actorKind: "anonymous",
			actorId: null,
			action: "core:auth.login-failed",
			targetKind: null,
			metadata: { reason: "access_denied" },
			ip: "203.0.113.9",
			userAgent: "Firefox",
		});
	});
});

describe("auditConfirmation", () => {
	it("records that a user signed in again to confirm a step, or why that failed", async () => {
		const input = {
			userId: "user-1",
			sessionId: "session-1",
			request: { ip: "203.0.113.9", userAgent: "Firefox" },
		};
		await auditConfirmation(db, input, clock.now);
		expect(await latest()).toMatchObject({
			action: "core:auth.confirmed",
			actorKind: "user",
			actorId: "user-1",
			targetKind: "session",
			targetId: "session-1",
			ip: "203.0.113.9",
		});
		await auditConfirmation(db, { ...input, reason: "not-fresh" }, clock.now);
		expect(await latest()).toMatchObject({
			action: "core:auth.confirm-failed",
			metadata: { reason: "not-fresh" },
		});
	});
});

describe("auditAccessListsChanged", () => {
	it("records the lists before and after, sorted, in the caller's transaction", async () => {
		const lists = (manage: string[]) => ({
			public: [],
			internal: ["staff", "board"],
			editorial: ["board"],
			manage,
		});
		await db.transaction((tx) =>
			auditAccessListsChanged(
				tx,
				{
					actor: { kind: "user", id: "admin-1" },
					typeId: "type-1",
					before: lists(["admins"]),
					after: lists(["admins", "board"]),
					request: { ip: "192.0.2.5" },
				},
				clock.now,
			),
		);
		expect(await latest()).toMatchObject({
			actorKind: "user",
			actorId: "admin-1",
			action: "core:meeting-type.access-changed",
			targetKind: "meeting-type",
			targetId: "type-1",
			ip: "192.0.2.5",
			metadata: {
				before: {
					public: [],
					internal: ["board", "staff"],
					editorial: ["board"],
					manage: ["admins"],
				},
				after: {
					public: [],
					internal: ["board", "staff"],
					editorial: ["board"],
					manage: ["admins", "board"],
				},
			},
		});
		await db.transaction((tx) =>
			auditAccessListsChanged(tx, {
				actor: { kind: "system" },
				typeId: "type-2",
				before: lists([]),
				after: lists([]),
			}),
		);
		expect(await latest()).toMatchObject({ targetId: "type-2", ip: null });
		expect(await verifyAuditChain(db)).toEqual({ ok: true, checked: 5 });
	});
});

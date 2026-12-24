import { afterAll, expect, it, vi } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { dateFromInstant } from "#lib/time/interop.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { pluginSetting, session, user } from "../db/schema/index.ts";
import { deleteUnusedUser } from "./delete.ts";

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 4);
afterAll(close);

const now = Temporal.Instant.from("2026-12-24T12:00:00Z");
const userDeleted = vi.fn();

async function account(sessionEnds?: Temporal.Instant) {
	const [row] = await db
		.insert(user)
		.values({
			name: "Ada",
			email: `${crypto.randomUUID()}@example.test`,
			locale: "en",
		})
		.returning({ id: user.id });
	const id = row!.id;
	await db.insert(pluginSetting).values({
		pluginId: "builtin:calendar",
		scope: "user",
		scopeId: id,
		value: {},
	});
	if (sessionEnds) {
		await db.insert(session).values({
			userId: id,
			token: crypto.randomUUID(),
			expiresAt: dateFromInstant(sessionEnds),
		});
	}
	return id;
}

const remove = (id: string) =>
	db.transaction((tx) =>
		deleteUnusedUser(
			tx,
			id,
			{ kind: "system" },
			{ events: { userDeleted }, clock: () => now },
		),
	);
const settingsOf = (scopeId: string) =>
	db.query.pluginSetting.findMany({ where: { scope: "user", scopeId } });

it("deletes an account with its ended sessions and settings, audited, with its event", async () => {
	const id = await account(now.subtract({ hours: 1 }));
	expect(await remove(id)).toBe(true);
	expect(await db.query.user.findFirst({ where: { id } })).toBeUndefined();
	expect(await settingsOf(id)).toEqual([]);
	expect(userDeleted).toHaveBeenCalledWith(expect.anything(), { userId: id });
	const audit = await db.query.auditLog.findMany({
		where: { action: "core:user.deleted" },
	});
	expect(audit.map((entry) => entry.targetId)).toEqual([id]);
	expect(await remove(id)).toBe(false);
});

it("keeps an account with a valid session", async () => {
	const id = await account(now.add({ hours: 1 }));
	expect(await remove(id)).toBe(false);
	expect(await settingsOf(id)).toHaveLength(1);
});

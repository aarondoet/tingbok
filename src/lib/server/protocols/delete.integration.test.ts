vi.mock("../jobs/index.ts", () => ({
	jobs: () => ({ enqueue: async () => "job" }),
}));
import { afterAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { meetingType, user } from "../db/schema/index.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { createProtocol } from "./create.ts";
import { deleteProtocol } from "./delete.ts";
import { noHooks } from "../../../../tests/helpers/hooks.ts";

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 4);
afterAll(async () => {
	await close();
});

const [creator] = await db
	.insert(user)
	.values({
		name: "Deleter",
		email: `deleter-${Math.random()}@example.test`,
		locale: "en",
	})
	.returning({ id: user.id });
const actor = { kind: "user" as const, id: creator!.id };

async function newType(shortName: string) {
	const [row] = await db
		.insert(meetingType)
		.values({
			name: `Type ${shortName} ${Math.random()}`,
			shortName,
			defaultStartTime: Temporal.PlainTime.from("19:00"),
			defaultDuration: Temporal.Duration.from({ minutes: 90 }),
			agendaStart: [{ title: "Welcome" }],
			agendaEnd: [{ title: "Close" }],
		})
		.returning({ id: meetingType.id });
	return row!.id;
}

describe("deleteProtocol", () => {
	it("records the deletion with a null date when the protocol has no start", async () => {
		const typeId = await newType("Undated");
		const created = await db.transaction((tx) =>
			createProtocol(
				tx,
				{
					typeId,
					date: Temporal.PlainDate.from("2026-12-24"),
					startNow: false,
				},
				{ hooks: noHooks, actor },
			),
		);
		const id = created!.id;
		// raw-sql: a protocol whose text carries no date, so the indexer left its start empty.
		await database.sql`UPDATE protocol SET starts_at_local = NULL WHERE id = ${id}`;

		const deleted = await db.transaction((tx) =>
			deleteProtocol(tx, id, {
				hooks: noHooks,
				reconcile: async () => {},
				actor,
			}),
		);
		expect(deleted).toBe(true);
		expect(
			await db.query.protocol.findFirst({ where: { id } }),
		).toBeUndefined();
		const events = await db.query.eventOutbox.findMany({
			where: { name: "core:protocol.deleted" },
		});
		expect(events.map((event) => event.payload)).toContainEqual(
			expect.objectContaining({ protocolId: id, date: null }),
		);
	});

	it("records the deletion with the protocol's date when it has one", async () => {
		const typeId = await newType("Dated");
		const created = await db.transaction((tx) =>
			createProtocol(
				tx,
				{
					typeId,
					date: Temporal.PlainDate.from("2026-12-24"),
					startNow: false,
				},
				{ hooks: noHooks, actor },
			),
		);
		const id = created!.id;
		// raw-sql: a protocol whose text names its start, as the indexer records it.
		await database.sql`UPDATE protocol SET starts_at_local = '2026-12-24 19:00:00' WHERE id = ${id}`;
		await db.transaction((tx) =>
			deleteProtocol(tx, id, {
				hooks: noHooks,
				reconcile: async () => {},
				actor,
			}),
		);
		const events = await db.query.eventOutbox.findMany({
			where: { name: "core:protocol.deleted" },
		});
		expect(events.map((event) => event.payload)).toContainEqual(
			expect.objectContaining({ protocolId: id, date: "2026-12-24" }),
		);
	});
});

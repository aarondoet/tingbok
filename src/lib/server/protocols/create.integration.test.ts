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
import { currentSource } from "../protocol-access/document.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { createProtocol } from "./create.ts";
import { noHooks } from "../../../../tests/helpers/hooks.ts";

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 4);
const DATE = Temporal.PlainDate.from("2026-12-24");

/** A signed-in user for the creator column (the foreign key needs a real account). */
const [creator] = await db
	.insert(user)
	.values({
		name: "Creator",
		email: `creator-${Math.random()}@example.test`,
		locale: "en",
	})
	.returning({ id: user.id });
const actor = { kind: "user" as const, id: creator!.id };

afterAll(async () => {
	await close();
});

/** A type with a short name and a starting agenda, inserted directly. */
async function newType(shortName: string, overrides = {}) {
	const [row] = await db
		.insert(meetingType)
		.values({
			name: `Type ${shortName} ${Math.random()}`,
			shortName,
			defaultStartTime: Temporal.PlainTime.from("19:00"),
			defaultDuration: Temporal.Duration.from({ minutes: 90 }),
			agendaStart: [{ title: "Welcome" }],
			agendaEnd: [{ title: "Close" }],
			...overrides,
		})
		.returning({ id: meetingType.id });
	return row!.id;
}

describe("createProtocol", () => {
	it("creates a planned protocol with its slug, its starting text and the audit entry", async () => {
		const typeId = await newType("Board");
		const created = await db.transaction((tx) =>
			createProtocol(
				tx,
				{ typeId, date: DATE, startNow: false },
				{ hooks: noHooks, actor },
			),
		);
		expect(created).toEqual({
			id: expect.any(String),
			slug: "board-2026-12-24",
			status: "planned",
		});
		const row = await db.query.protocol.findFirst({
			where: { id: created!.id },
		});
		expect(row?.status).toBe("planned");
		expect(row?.createdBy).toBe(actor.id);
		const text = await currentSource(db, created!.id);
		expect(
			text.startsWith("---\ndate: 2026-12-24 19:00\nend: 20:30\n---\n"),
		).toBe(true);
		expect(text).toContain("## Welcome");
		expect(text).toContain("## Close");
		const audit = await db.query.auditLog.findFirst({
			where: { targetId: created!.id },
		});
		expect(audit?.action).toBe("core:protocol.created");
	});

	it("starts in progress when the meeting starts now", async () => {
		const typeId = await newType("Now");
		const created = await db.transaction((tx) =>
			createProtocol(
				tx,
				{ typeId, date: DATE, startNow: true },
				{ hooks: noHooks, actor },
			),
		);
		expect(created?.status).toBe("in-progress");
	});

	it("gives two concurrent creations for one date distinct slugs", async () => {
		const typeId = await newType("Race");
		const results = await Promise.all(
			[0, 1, 2].map(() =>
				db.transaction((tx) =>
					createProtocol(
						tx,
						{ typeId, date: DATE, startNow: false },
						{ hooks: noHooks, actor },
					),
				),
			),
		);
		const slugs = results.map((result) => result!.slug).sort();
		expect(slugs).toEqual([
			"race-2026-12-24",
			"race-2026-12-24-2",
			"race-2026-12-24-3",
		]);
		const rows = await db.query.protocol.findMany({
			columns: { slug: true },
			where: { typeId },
		});
		expect(rows).toHaveLength(3);
	});

	it("refuses an unknown type with a typed error, without writing anything", async () => {
		await expect(
			db.transaction((tx) =>
				createProtocol(
					tx,
					{
						typeId: "00000000-0000-4000-8000-0000000000ff",
						date: DATE,
						startNow: false,
					},
					{ hooks: noHooks, actor },
				),
			),
		).rejects.toMatchObject({ body: { code: "meeting-type-not-found" } });
	});
});

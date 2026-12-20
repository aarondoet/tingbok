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
import { createPlanned, createProtocol } from "./create.ts";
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
	it("keeps the input date when a before hook patches the date into something that is not a date", async () => {
		const typeId = await newType("Patched");
		// A before hook returns the payload with a text where the date was: the date of the input stays.
		const hooks = {
			run: async (
				_point: unknown,
				payload: unknown,
				options?: { tx?: unknown },
			) =>
				options?.tx === undefined
					? { ...(payload as object), date: "soon" }
					: undefined,
		} as never;
		const created = await db.transaction((tx) =>
			createPlanned(
				tx,
				{
					typeId,
					originKey: "patched-text",
					date: DATE,
					frontMatter: {},
					agenda: [],
				},
				{ hooks, actor: { kind: "system" } },
			),
		);
		expect(created.created).toBe(true);
		const row = await db.query.protocol.findFirst({
			where: { id: created.protocolId },
		});
		expect(row?.slug).toBe("patched-2026-12-24");
	});

	it("uses a date-time that a before hook patches in", async () => {
		const typeId = await newType("Timed");
		const hooks = {
			run: async (
				_point: unknown,
				payload: unknown,
				options?: { tx?: unknown },
			) =>
				options?.tx === undefined
					? {
							...(payload as object),
							date: Temporal.PlainDateTime.from("2026-12-25T18:00"),
						}
					: undefined,
		} as never;
		const created = await db.transaction((tx) =>
			createPlanned(
				tx,
				{
					typeId,
					originKey: "timed-text",
					date: DATE,
					frontMatter: {},
					agenda: [],
				},
				{ hooks, actor: { kind: "system" } },
			),
		);
		const row = await db.query.protocol.findFirst({
			where: { id: created.protocolId },
		});
		expect(row?.slug).toBe("timed-2026-12-25");
	});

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

describe("createPlanned", () => {
	const at = Temporal.PlainDateTime.from("2026-12-24T18:30");
	const input = (
		typeId: string,
		originKey = "builtin:meetings/meeting:N-1",
	) => ({
		typeId,
		originKey,
		date: at,
		frontMatter: { location: "Room 2" },
		agenda: ["Budget"],
	});

	it("emits core:protocol.created with the day only, so the webhook date check accepts it", async () => {
		const typeId = await newType("Hookday");
		const created = await db.transaction((tx) =>
			createPlanned(tx, input(typeId, "builtin:meetings/meeting:N-day"), {
				hooks: noHooks,
				actor: { kind: "system" },
			}),
		);
		const events = await db.query.eventOutbox.findMany({
			where: { name: "core:protocol.created" },
		});
		const event = events.find(
			(row) =>
				(row.payload as { protocolId?: string }).protocolId ===
				created.protocolId,
		);
		expect(event?.payload).toMatchObject({ date: "2026-12-24" });
	});

	it("creates a planned protocol with the date and time, the claimed key and the meeting's agenda", async () => {
		const typeId = await newType("Plan");
		const created = await db.transaction((tx) =>
			createPlanned(tx, input(typeId), {
				hooks: noHooks,
				actor: { kind: "system" },
			}),
		);
		expect(created).toEqual({ protocolId: expect.any(String), created: true });
		const row = await db.query.protocol.findFirst({
			where: { id: created.protocolId },
		});
		expect(row?.status).toBe("planned");
		expect(row?.slug).toBe("plan-2026-12-24");
		expect(row?.originKey).toBe("builtin:meetings/meeting:N-1");
		const text = await currentSource(db, created.protocolId);
		expect(
			text.startsWith('---\ndate: 2026-12-24 18:30\nlocation: "Room 2"\n---\n'),
		).toBe(true);
		expect(text.indexOf("## Welcome")).toBeLessThan(text.indexOf("## Budget"));
		expect(text.indexOf("## Budget")).toBeLessThan(text.indexOf("## Close"));
	});

	it("returns the protocol an earlier request with the same origin created, and writes nothing", async () => {
		const typeId = await newType("Again");
		const first = await db.transaction((tx) =>
			createPlanned(tx, input(typeId, "origin-again"), {
				hooks: noHooks,
				actor: { kind: "system" },
			}),
		);
		const second = await db.transaction((tx) =>
			createPlanned(tx, input(typeId, "origin-again"), {
				hooks: noHooks,
				actor: { kind: "system" },
			}),
		);
		expect(second).toEqual({ protocolId: first.protocolId, created: false });
		const rows = await db.query.protocol.findMany({ where: { typeId } });
		expect(rows).toHaveLength(1);
	});

	it("creates one protocol for concurrent requests with one origin key", async () => {
		const typeId = await newType("Burst");
		const results = await Promise.all(
			[0, 1, 2].map(() =>
				db.transaction((tx) =>
					createPlanned(tx, input(typeId, "origin-burst"), {
						hooks: noHooks,
						actor: { kind: "system" },
					}),
				),
			),
		);
		expect(results.filter((result) => result.created)).toHaveLength(1);
		expect(new Set(results.map((result) => result.protocolId)).size).toBe(1);
		const rows = await db.query.protocol.findMany({ where: { typeId } });
		expect(rows).toHaveLength(1);
	});

	it("takes a plain date as the whole meeting, without a time in the front matter", async () => {
		const typeId = await newType("Daily");
		const created = await db.transaction((tx) =>
			createPlanned(
				tx,
				{
					typeId,
					originKey: "origin-daily",
					date: DATE,
					frontMatter: {},
					agenda: [],
				},
				{ hooks: noHooks, actor: { kind: "system" } },
			),
		);
		const text = await currentSource(db, created.protocolId);
		expect(text.startsWith("---\ndate: 2026-12-24\n---\n")).toBe(true);
	});

	it("refuses an unknown type with a typed error, without writing anything", async () => {
		await expect(
			db.transaction((tx) =>
				createPlanned(
					tx,
					{ ...input("00000000-0000-4000-8000-0000000000ee", "origin-gone") },
					{ hooks: noHooks, actor: { kind: "system" } },
				),
			),
		).rejects.toMatchObject({ body: { code: "meeting-type-not-found" } });
	});
});

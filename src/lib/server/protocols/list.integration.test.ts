vi.mock("../jobs/index.ts", () => ({
	jobs: () => ({ enqueue: async () => "job" }),
}));
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { meetingType, protocol } from "../db/schema/index.ts";
import {
	loadPolicy,
	startPermissions,
	stopPermissions,
} from "../permissions/index.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { createProtocol } from "./create.ts";
import { dateTextOf, listProtocols, PAGE_SIZE } from "./list.ts";
import { noHooks } from "../../../../tests/helpers/hooks.ts";

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 4);
const actor = { kind: "system" as const };
const first: { typeId?: string } = {};

beforeAll(async () => {
	startPermissions(config, { database: db, bus: undefined });
	const [type] = await db
		.insert(meetingType)
		.values({ name: "List board", shortName: "Lboard" })
		.returning({ id: meetingType.id });
	first.typeId = type!.id;
	for (const [day, startNow] of [
		["2026-01-05", false],
		["2026-02-05", true],
		["2026-03-05", false],
	] as const) {
		await db.transaction((tx) =>
			createProtocol(
				tx,
				{ typeId: first.typeId!, date: Temporal.PlainDate.from(day), startNow },
				{ hooks: noHooks, actor: { kind: "system" } },
			),
		);
	}
});
afterAll(async () => {
	stopPermissions();
	await close();
});

const filterAll = () =>
	loadPolicy().then((policy) => policy.filter(actor, "core:protocol.read"));

describe("the protocol list", () => {
	it("lists the newest protocol first, with the date from its slug while planned", async () => {
		const result = await listProtocols(db, await filterAll(), { page: 1 });
		expect(result.total).toBe(3);
		expect(result.pages).toBe(1);
		expect(result.rows.map((row) => row.slug)).toEqual([
			"lboard-2026-03-05",
			"lboard-2026-02-05",
			"lboard-2026-01-05",
		]);
		expect(result.rows[1]).toMatchObject({
			status: "in-progress",
			date: "2026-02-05",
		});
	});

	it("lists a planned meeting that moved under its new date, and finds it there", async () => {
		const at = { slug: "lboard-2026-01-05" };
		const [row] = await db.query.protocol.findMany({ where: at });
		const start = (startsAtLocal: Temporal.PlainDateTime | null) =>
			db
				.update(protocol)
				.set({ startsAtLocal, dateOnly: false })
				.where(eq(protocol.id, row!.id));
		await start(Temporal.PlainDateTime.from("2026-04-09T18:00"));
		const filter = await filterAll();
		const all = await listProtocols(db, filter, { page: 1 });
		expect(all.rows[0]).toMatchObject({ ...at, status: "planned" });
		expect(all.rows[0]?.date).toContain("2026-04-09");
		const april = await listProtocols(db, filter, {
			page: 1,
			from: Temporal.PlainDate.from("2026-04-01"),
			to: Temporal.PlainDate.from("2026-04-30"),
		});
		expect(april.rows.map(({ slug }) => slug)).toEqual([at.slug]);
		await start(null);
	});

	it("filters by type, status and a date range", async () => {
		const filter = await filterAll();
		const byStatus = await listProtocols(db, filter, {
			page: 1,
			status: "in-progress",
		});
		expect(byStatus.rows.map((row) => row.slug)).toEqual(["lboard-2026-02-05"]);
		const byType = await listProtocols(db, filter, {
			page: 1,
			typeId: first.typeId,
		});
		expect(byType.total).toBe(3);
		const byRange = await listProtocols(db, filter, {
			page: 1,
			from: Temporal.PlainDate.from("2026-02-01"),
			to: Temporal.PlainDate.from("2026-02-28"),
		});
		expect(byRange.rows.map((row) => row.slug)).toEqual(["lboard-2026-02-05"]);
	});

	it("shows nothing for a filter that admits no type", async () => {
		const policy = await loadPolicy();
		const none = policy.filter({ kind: "anonymous" }, "core:protocol.read");
		const result = await listProtocols(db, none, { page: 1 });
		expect(result).toEqual({ rows: [], total: 0, pages: 1 });
	});

	it("pages with PAGE_SIZE rows and reports the pages", async () => {
		const [type] = await db
			.insert(meetingType)
			.values({ name: "Paged", shortName: "Paged" })
			.returning({ id: meetingType.id });
		for (let day = 1; day <= PAGE_SIZE + 1; day += 1) {
			const date = Temporal.PlainDate.from({ year: 2025, month: 1, day });
			await db.transaction((tx) =>
				createProtocol(
					tx,
					{ typeId: type!.id, date, startNow: false },
					{ hooks: noHooks, actor },
				),
			);
		}
		const filter = await filterAll();
		const page2 = await listProtocols(db, filter, {
			page: 2,
			typeId: type!.id,
		});
		expect(page2.total).toBe(PAGE_SIZE + 1);
		expect(page2.pages).toBe(2);
		expect(page2.rows).toHaveLength(1);
		expect(page2.rows[0]?.slug).toBe("paged-2025-01-01");
	});

	it("reads the date of a protocol from its start when the indexer has written one", () => {
		expect(
			dateTextOf({
				slug: "x-2026-01-01",
				startsAtLocal: Temporal.PlainDateTime.from("2026-01-02T18:30"),
				dateOnly: false,
			}),
		).toBe("2026-01-02 18:30");
		expect(
			dateTextOf({
				slug: "x-2026-01-01-2",
				startsAtLocal: Temporal.PlainDateTime.from("2026-01-02T00:00"),
				dateOnly: true,
			}),
		).toBe("2026-01-02");
		expect(
			dateTextOf({
				slug: "x-2026-01-01-2",
				startsAtLocal: null,
				dateOnly: false,
			}),
		).toBe("2026-01-01");
	});

	it("keeps the protocol table in use", async () => {
		const rows = await db.select().from(protocol);
		expect(rows.length).toBeGreaterThan(0);
	});
});

vi.mock("../jobs/index.ts", () => ({
	jobs: () => ({ enqueue: async () => "job" }),
}));
import { afterAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { noHooks } from "../../../../tests/helpers/hooks.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { meetingType, user } from "../db/schema/index.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { createProtocol } from "./create.ts";
import {
	createPlannedFor,
	deletePlannedFor,
	plannedProtocolsOf,
} from "./planned.ts";
import { liveSyntaxRegistry } from "../../plugin-runtime/syntax.ts";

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
		name: "Planner",
		email: `planner-${Math.random()}@example.test`,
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
			agendaStart: [],
			agendaEnd: [],
		})
		.returning({ id: meetingType.id });
	return row!.id;
}

const DATE = Temporal.PlainDate.from("2026-12-24");

describe("createPlannedFor under concurrency", () => {
	it("creates one planned protocol when two creators ask for the same origin key at once", async () => {
		const typeId = await newType("Race");
		const input = {
			typeId,
			originKey: "race-1",
			date: DATE,
			frontMatter: {},
			agenda: [],
		};
		const results = await Promise.all([
			createPlannedFor(
				{ database: db, hooks: noHooks, reconcile: async () => {} },
				input,
			),
			createPlannedFor(
				{ database: db, hooks: noHooks, reconcile: async () => {} },
				input,
			),
		]);
		expect(results.map((result) => result.created).sort()).toEqual([
			false,
			true,
		]);
		expect(results[0]!.protocolId).toBe(results[1]!.protocolId);
		expect(
			await db.query.protocol.findMany({
				columns: { id: true },
				where: { typeId },
			}),
		).toHaveLength(1);
	});
});

describe("deletePlannedFor", () => {
	it("deletes a planned protocol, reconciling its items first", async () => {
		const typeId = await newType("Gone");
		const { protocolId } = await createPlannedFor(
			{ database: db, hooks: noHooks, reconcile: async () => {} },
			{ typeId, originKey: "gone-1", date: DATE, frontMatter: {}, agenda: [] },
		);
		const reconcile = vi.fn(async () => {});
		const result = await deletePlannedFor(
			{ database: db, hooks: noHooks, reconcile },
			protocolId,
		);
		expect(result).toEqual({ deleted: true });
		expect(reconcile).toHaveBeenCalledWith(expect.anything(), protocolId);
		expect(
			await db.query.protocol.findFirst({ where: { id: protocolId } }),
		).toBeUndefined();
	});

	it("refuses a protocol that has started, and leaves it in place", async () => {
		const typeId = await newType("Started");
		const created = await db.transaction((tx) =>
			createProtocol(
				tx,
				{ typeId, date: DATE, startNow: true },
				{ hooks: noHooks, actor },
			),
		);
		const reconcile = vi.fn(async () => {});
		const result = await deletePlannedFor(
			{ database: db, hooks: noHooks, reconcile },
			created.id,
		);
		expect(result).toEqual({ deleted: false });
		expect(reconcile).not.toHaveBeenCalled();
		const row = await db.query.protocol.findFirst({
			columns: { status: true },
			where: { id: created.id },
		});
		expect(row?.status).toBe("in-progress");
	});

	it("answers false for a protocol that does not exist", async () => {
		const result = await deletePlannedFor(
			{ database: db, hooks: noHooks, reconcile: async () => {} },
			"00000000-0000-4000-8000-0000000000dd",
		);
		expect(result).toEqual({ deleted: false });
		expect(
			await db.query.protocol.findMany({
				columns: { id: true },
				where: { id: "00000000-0000-4000-8000-0000000000dd" },
			}),
		).toEqual([]);
	});
});

describe("plannedProtocolsOf", () => {
	// The reconcile of a deletion needs the indexer's registry and context; no plugin contributes syntax here.
	const indexer = async () =>
		({
			registry: () => liveSyntaxRegistry(),
			context: async () => ({}),
		}) as never;

	it("creates a planned protocol and deletes it again through the same operations", async () => {
		const typeId = await newType("Wired");
		const planned = plannedProtocolsOf(() => ({
			database: db,
			hooks: noHooks,
			indexer,
		}));
		const created = await planned.create({
			typeId,
			originKey: "wired-1",
			date: DATE,
			frontMatter: {},
			agenda: [],
		});
		expect(created.created).toBe(true);
		expect(await planned.remove(created.protocolId)).toEqual({ deleted: true });
		expect(
			await db.query.protocol.findFirst({
				where: { id: created.protocolId },
			}),
		).toBeUndefined();
	});
});

vi.mock("../jobs/index.ts", () => ({
	jobs: () => ({ enqueue: async () => "job" }),
}));
import { error } from "@sveltejs/kit";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HookAbort } from "@tingbok/plugin-sdk";
import { configFor } from "../../../../tests/helpers/db.ts";
import { noHooks } from "../../../../tests/helpers/hooks.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import {
	meetingType,
	protocol,
	protocolAttachment,
	protocolExport,
	storedFile,
} from "../db/schema/index.ts";
import { deleteProtocol } from "./delete.ts";
import { purgeProtocol } from "./purge.ts";

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 4);
afterAll(close);

const now = Temporal.Instant.from("2026-12-24T12:00:00Z");
const actor = { kind: "system" as const };
const reconcile = vi.fn(async () => {});
let slug = 0;
let types = 0;

async function file(kind: string) {
	const [row] = await db
		.insert(storedFile)
		.values({
			storageKey: `files/${crypto.randomUUID()}`,
			state: "committed",
			size: 1,
			sha256: "a".repeat(64),
			mime: "text/plain",
			kind,
			deleteAfter: now,
		})
		.returning({ id: storedFile.id });
	return row!.id;
}

/** A protocol with an attachment and an export, and the ids of their files. */
async function seeded(status: "planned" | "publishing" = "planned") {
	const [type] = await db
		.insert(meetingType)
		.values({
			name: `Type ${crypto.randomUUID()}`,
			shortName: `T${++types}`,
			defaultStartTime: Temporal.PlainTime.from("19:00"),
			defaultDuration: Temporal.Duration.from({ minutes: 90 }),
			agendaStart: [],
			agendaEnd: [],
		})
		.returning({ id: meetingType.id });
	slug += 1;
	const [row] = await db
		.insert(protocol)
		.values({
			slug: `t-2020-01-01-${slug}`,
			typeId: type!.id,
			status,
			...(status === "publishing" ? { draftedAt: now } : {}),
		})
		.returning({ id: protocol.id });
	const files = [await file("attachment"), await file("export")];
	await db.insert(protocolAttachment).values({
		protocolId: row!.id,
		name: "a.txt",
		access: "public",
		fileId: files[0]!,
	});
	await db.insert(protocolExport).values({
		protocolId: row!.id,
		kind: "protocol",
		access: "public",
		fileId: files[1]!,
		templateVersion: 1,
	});
	return { id: row!.id, files };
}

const purge = (id: string, dryRun = false, hooks = noHooks) =>
	db.transaction((tx) =>
		purgeProtocol({ hooks, reconcile }, tx, id, { actor, dryRun }),
	);
const exists = async (id: string) =>
	(await db.query.protocol.findFirst({ where: { id } })) !== undefined;

beforeEach(() => reconcile.mockClear());

describe("purgeProtocol", () => {
	it("deletes the protocol, reconciles its items and marks its files", async () => {
		const { id, files } = await seeded();
		expect(await purge(id)).toBe(true);
		expect(await exists(id)).toBe(false);
		expect(reconcile).toHaveBeenCalledOnce();
		const states = await db.query.storedFile.findMany({
			where: { id: { in: files } },
			columns: { state: true },
		});
		expect(states).toEqual([{ state: "deleting" }, { state: "deleting" }]);
		expect(await purge(id)).toBe(false);
	});

	it("leaves the plugins alone on a dry run", async () => {
		const { id } = await seeded();
		expect(await purge(id, true)).toBe(true);
		expect(reconcile).not.toHaveBeenCalled();
	});

	it("skips a protocol being published and one a hook keeps, and nothing changes", async () => {
		const publishing = await seeded("publishing");
		expect(await purge(publishing.id)).toBe(false);
		const held = await seeded();
		const veto = {
			run: async () => {
				throw new HookAbort(
					Object.assign(() => "held", {
						key: "held",
						parts: () => [],
					}) as never,
				);
			},
		} as never;
		expect(await purge(held.id, false, veto)).toBe(false);
		expect(await exists(publishing.id)).toBe(true);
		expect(await exists(held.id)).toBe(true);
	});

	it("passes a failure on", async () => {
		const { id } = await seeded();
		const broken = {
			run: async () => {
				throw new Error("hook broke");
			},
		} as never;
		await expect(purge(id, false, broken)).rejects.toThrow("hook broke");
		const refused = { run: async () => error(500) } as never;
		await expect(purge(id, false, refused)).rejects.toMatchObject({
			status: 500,
		});
	});
});

describe("deleteProtocol", () => {
	it("refuses a protocol that changed since the caller saw it", async () => {
		const { id } = await seeded();
		const remove = (expectedVersion: number) =>
			db.transaction((tx) =>
				deleteProtocol(tx, id, {
					hooks: noHooks,
					reconcile,
					actor,
					expectedVersion,
					clock: () => now,
				}),
			);
		await db.update(protocol).set({ version: 2 }).where(eq(protocol.id, id));
		await expect(remove(1)).rejects.toMatchObject({
			body: { code: "protocol-changed" },
		});
		expect(await remove(2)).toBe(true);
	});
});

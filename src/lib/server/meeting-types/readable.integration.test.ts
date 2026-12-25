import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { noHooks } from "../../../../tests/helpers/hooks.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { startPermissions, stopPermissions } from "../permissions/index.ts";
import { createMeetingType, replaceAccessLists } from "./admin.ts";
import { readersOf, typeReaderOf } from "./readable.ts";

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 2);
const actor = {
	kind: "user" as const,
	id: "00000000-0000-4000-8000-0000000000a2",
};
const request = { ip: "192.0.2.2", userAgent: "Vitest" };

beforeAll(() => {
	startPermissions(config, { database: db, bus: undefined });
});
afterAll(async () => {
	stopPermissions();
	await close();
});

/** A new type with the given access lists, returned by its id. */
async function typeWith(
	name: string,
	lists: Parameters<typeof replaceAccessLists>[2],
): Promise<string> {
	return db.transaction(async (tx) => {
		const id = await createMeetingType(
			tx,
			{ name, shortName: name.slice(0, 2) },
			"en",
			{ hooks: noHooks, actor, request },
		);
		await replaceAccessLists(tx, id, lists, { hooks: noHooks, actor });
		return id;
	});
}

describe("the readers of a meeting type", () => {
	it("is undefined for a type that does not exist", async () => {
		expect(
			await readersOf(db, "00000000-0000-4000-8000-0000000000fd"),
		).toBeUndefined();
	});

	it("is everyone who is signed in when the public list is empty, with the groups the other lists name", async () => {
		const id = await typeWith("Open", {
			public: [],
			internal: ["board"],
			editorial: ["editors", "board"],
			manage: [],
		});
		expect(await readersOf(db, id)).toEqual({
			everyone: true,
			groups: ["board", "editors"],
		});
	});

	it("is everyone, without groups, when no list names one", async () => {
		const id = await typeWith("Bare", {
			public: [],
			internal: [],
			editorial: [],
			manage: [],
		});
		expect(await readersOf(db, id)).toEqual({ everyone: true, groups: [] });
	});

	it("is the groups of every list, sorted and without repeats, once the public list has groups", async () => {
		const id = await typeWith("Closed", {
			public: ["staff", "members"],
			internal: ["board", "staff"],
			editorial: ["editors"],
			manage: ["board"],
		});
		expect(await readersOf(db, id)).toEqual({
			everyone: false,
			groups: ["board", "editors", "members", "staff"],
		});
	});

	it("is offered to plugins through the type reader", async () => {
		const id = await typeWith("Offered", {
			public: ["staff"],
			internal: [],
			editorial: [],
			manage: [],
		});
		const reader = typeReaderOf({
			database: () => db,
			groups: { current: async () => ({ kind: "anonymous" }) } as never,
			policy: async () => ({}) as never,
		});
		expect(await reader.readers(id)).toEqual({
			everyone: false,
			groups: ["staff"],
		});
	});
});

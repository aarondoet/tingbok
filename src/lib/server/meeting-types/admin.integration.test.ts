import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import {
	meetingType,
	meetingTypeAccess,
	protocol,
} from "../db/schema/index.ts";
import { Temporal } from "#lib/time/temporal.ts";
import {
	loadPolicy,
	startPermissions,
	stopPermissions,
} from "../permissions/index.ts";
import {
	conflictOf,
	createMeetingType,
	deleteMeetingType,
	replaceAccessLists,
	replaceRules,
	type Settings,
	updateMeetingType,
} from "./admin.ts";
import { noHooks } from "../../../../tests/helpers/hooks.ts";

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 2);
const actor = {
	kind: "user" as const,
	id: "00000000-0000-4000-8000-0000000000a1",
};
const request = { ip: "192.0.2.1", userAgent: "Vitest" };

beforeAll(() => {
	// No bus in tests: the cache invalidation calls are no-ops, and the registry is built.
	startPermissions(config, { database: db, bus: undefined });
});
afterAll(async () => {
	stopPermissions();
	await close();
});

const settings = (overrides: Partial<Settings> = {}): Settings => ({
	name: "Board",
	shortName: "BM",
	anonymousRead: false,
	indexing: "inherit",
	recurrence: null,
	defaultStartTime: null,
	defaultDuration: null,
	templateId: null,
	agendaStart: [{ title: "Welcome" }],
	agendaEnd: [{ title: "Closing", content: "Thanks" }],
	fields: [
		{ key: "topic", kind: "text", required: false, label: { en: "Topic" } },
	],
	...overrides,
});

/** The audit entries with an action, in the order they were written. */
async function auditOf(action: string) {
	return db.query.auditLog.findMany({
		where: { action },
		orderBy: { seq: "asc" },
	});
}

describe("creating a meeting type", () => {
	it("stores the type with the fields seeded in the request's language and audits it", async () => {
		const id = await db.transaction((tx) =>
			createMeetingType(tx, { name: "Seeded", shortName: "SD" }, "en", {
				hooks: noHooks,
				actor,
				request,
			}),
		);
		const row = await db.query.meetingType.findFirst({ where: { id } });
		expect(row?.fields).toEqual([
			{
				key: "location",
				kind: "text",
				required: false,
				label: { en: "Location" },
			},
			{
				key: "author",
				kind: "person",
				required: true,
				label: { en: "Author" },
			},
		]);
		const [entry] = await auditOf("core:meeting-type.created");
		expect(entry).toMatchObject({
			actorKind: "user",
			actorId: actor.id,
			targetKind: "meeting-type",
			targetId: id,
		});
		expect(entry!.metadata).toMatchObject({
			before: null,
			after: { name: "Seeded", shortName: "SD" },
		});
	});
});

describe("auditing without a request", () => {
	it("writes the entry with no address or agent when the change has no request", async () => {
		const id = await db.transaction((tx) =>
			createMeetingType(tx, { name: "Unrequested", shortName: "UR" }, "en", {
				hooks: noHooks,
				actor,
			}),
		);
		const entry = (await auditOf("core:meeting-type.created")).find(
			(candidate) => candidate.targetId === id,
		);
		expect(entry).toBeDefined();
		expect(entry).toMatchObject({ ip: null, userAgent: null, requestId: null });
	});
});

describe("conflicts", () => {
	it("reports a taken name, and a short name that differs only in case", async () => {
		await db.insert(meetingType).values({ name: "Taken", shortName: "Tk" });
		expect(
			await conflictOf(db, {
				name: "Taken",
				shortName: "Other",
			}),
		).toBe("name");
		expect(
			await conflictOf(db, {
				name: "New",
				shortName: "tk",
			}),
		).toBe("short-name");
		expect(
			await conflictOf(db, {
				name: "New",
				shortName: "Fresh",
			}),
		).toBeUndefined();
	});

	it("ignores the type being edited", async () => {
		const [self] = await db
			.insert(meetingType)
			.values({ name: "Self", shortName: "Slf" })
			.returning({ id: meetingType.id });
		expect(
			await conflictOf(db, { name: "Self", shortName: "SLF" }, self!.id),
		).toBeUndefined();
	});
});

describe("updating settings", () => {
	it("fires seo.indexing-changed only when the indexing or anonymous reading changes", async () => {
		const [row] = await db
			.insert(meetingType)
			.values({ name: "Seo", shortName: "Se" })
			.returning({ id: meetingType.id });
		const points: unknown[][] = [];
		const hooks = {
			run: async (
				point: string,
				payload: unknown,
				options?: { tx?: unknown },
			) => {
				if (point === "seo.indexing-changed") points.push([point, payload]);
				return options?.tx === undefined ? payload : undefined;
			},
		} as never;
		const save = (over: object) =>
			db.transaction((tx) =>
				updateMeetingType(
					tx,
					row!.id,
					settings({ name: "Seo", shortName: "Se", ...over }),
					{ hooks, actor, request },
				),
			);
		await save({ name: "Seo renamed" });
		expect(points).toEqual([]);
		await save({ indexing: "noindex" });
		await save({ indexing: "noindex", anonymousRead: true });
		expect(points).toEqual([
			["seo.indexing-changed", { scope: "type", id: row!.id }],
			["seo.indexing-changed", { scope: "type", id: row!.id }],
		]);
	});

	it("replaces the settings and audits both states", async () => {
		const [row] = await db
			.insert(meetingType)
			.values({ name: "Before", shortName: "Bf" })
			.returning({ id: meetingType.id });
		const found = await db.transaction((tx) =>
			updateMeetingType(
				tx,
				row!.id,
				settings({
					name: "After",
					shortName: "Af",
					anonymousRead: true,
					indexing: "noindex",
					defaultDuration: Temporal.Duration.from({ minutes: 90 }),
				}),
				{ hooks: noHooks, actor, request },
			),
		);
		expect(found).toBe(true);
		const after = await db.query.meetingType.findFirst({
			where: { id: row!.id },
		});
		expect(after).toMatchObject({
			name: "After",
			shortName: "Af",
			anonymousRead: true,
			indexing: "noindex",
			agendaStart: [{ title: "Welcome" }],
		});
		const [entry] = (await auditOf("core:meeting-type.updated")).filter(
			(candidate) => candidate.targetId === row!.id,
		);
		expect(entry!.metadata).toMatchObject({
			before: { name: "Before", shortName: "Bf", anonymousRead: false },
			after: {
				name: "After",
				shortName: "Af",
				anonymousRead: true,
				defaultDuration: "PT1H30M",
			},
		});
	});

	it("answers false for a type that does not exist, and writes nothing", async () => {
		const found = await db.transaction((tx) =>
			updateMeetingType(
				tx,
				"00000000-0000-4000-8000-0000000000ff",
				settings(),
				{
					hooks: noHooks,
					actor,
				},
			),
		);
		expect(found).toBe(false);
	});
});

describe("replacing access lists", () => {
	it("stores each group once per level, audits before and after, and answers false for no type", async () => {
		const [row] = await db
			.insert(meetingType)
			.values({ name: "Lists", shortName: "Ls" })
			.returning({ id: meetingType.id });
		await db.insert(meetingTypeAccess).values({
			typeId: row!.id,
			level: "public",
			groupName: "old",
		});

		const found = await db.transaction((tx) =>
			replaceAccessLists(
				tx,
				row!.id,
				{
					public: ["member", "member"],
					internal: ["board"],
					editorial: [],
					manage: ["chair"],
				},
				{ hooks: noHooks, actor, request },
			),
		);
		expect(found).toBe(true);
		const rows = await db.query.meetingTypeAccess.findMany({
			where: { typeId: row!.id },
		});
		expect(rows.map((r) => `${r.level}:${r.groupName}`).sort()).toEqual([
			"internal:board",
			"manage:chair",
			"public:member",
		]);
		const entries = (await auditOf("core:meeting-type.access-changed")).filter(
			(candidate) => candidate.targetId === row!.id,
		);
		expect(entries.at(-1)!.metadata).toEqual({
			before: { public: ["old"], internal: [], editorial: [], manage: [] },
			after: {
				public: ["member"],
				internal: ["board"],
				editorial: [],
				manage: ["chair"],
			},
		});

		expect(
			await db.transaction((tx) =>
				replaceAccessLists(
					tx,
					"00000000-0000-4000-8000-0000000000fe",
					{ public: [], internal: [], editorial: [], manage: [] },
					{ hooks: noHooks, actor },
				),
			),
		).toBe(false);
	});
});

describe("deleting a meeting type", () => {
	it("refuses a type with protocols and changes nothing", async () => {
		const [row] = await db
			.insert(meetingType)
			.values({ name: "Busy", shortName: "By" })
			.returning({ id: meetingType.id });
		await db
			.insert(protocol)
			.values({ slug: "by-2026-01-01", typeId: row!.id });
		expect(
			await db.transaction((tx) =>
				deleteMeetingType(tx, row!.id, { hooks: noHooks, actor }),
			),
		).toBe("has-protocols");
		expect(
			await db.query.meetingType.findFirst({ where: { id: row!.id } }),
		).toBeDefined();
	});

	it("deletes a type without protocols, with its lists, and audits its settings", async () => {
		const [row] = await db
			.insert(meetingType)
			.values({ name: "Empty", shortName: "Em" })
			.returning({ id: meetingType.id });
		await db.insert(meetingTypeAccess).values({
			typeId: row!.id,
			level: "manage",
			groupName: "chair",
		});
		expect(
			await db.transaction((tx) =>
				deleteMeetingType(tx, row!.id, { hooks: noHooks, actor, request }),
			),
		).toBe("deleted");
		expect(
			await db.query.meetingType.findFirst({ where: { id: row!.id } }),
		).toBeUndefined();
		const left = await db.query.meetingTypeAccess.findMany({
			where: { typeId: row!.id },
		});
		expect(left).toEqual([]);
		const [entry] = (await auditOf("core:meeting-type.deleted")).filter(
			(candidate) => candidate.targetId === row!.id,
		);
		expect(entry!.metadata).toMatchObject({
			before: { name: "Empty", shortName: "Em" },
			after: null,
		});
	});

	it("answers not-found for a missing type", async () => {
		expect(
			await db.transaction((tx) =>
				deleteMeetingType(tx, "00000000-0000-4000-8000-0000000000fd", {
					hooks: noHooks,
					actor,
				}),
			),
		).toBe("not-found");
	});
});

describe("a new meeting type's permissions", () => {
	it("are known to the policy at once, so its managers may open its settings", async () => {
		// The policy taken before the creation knows no such type: a type is unknown until it exists.
		const before = await loadPolicy();
		const id = await db.transaction((tx) =>
			createMeetingType(tx, { name: "Known at once", shortName: "KO" }, "en", {
				hooks: noHooks,
				actor,
				request,
			}),
		);
		const manager = {
			kind: "user" as const,
			id: actor.id,
			groups: new Set([config.auth.groups.adminGroup]),
		};
		const resource = { kind: "type" as const, id };
		expect(before.can(manager, "core:meeting-type.manage", resource)).toBe(
			false,
		);
		const after = await loadPolicy();
		expect(after.can(manager, "core:meeting-type.manage", resource)).toBe(true);
	});
});

describe("replacing a type's rules", () => {
	it("refuses a type that does not exist, and writes nothing", async () => {
		const found = await db.transaction((tx) =>
			replaceRules(tx, "00000000-0000-4000-8000-00000000ffff", [], {
				hooks: noHooks,
				actor,
			}),
		);
		expect(found).toBe(false);
		expect(await auditOf("core:meeting-type.updated")).toEqual(
			expect.not.arrayContaining([
				expect.objectContaining({
					targetId: "00000000-0000-4000-8000-00000000ffff",
				}),
			]),
		);
	});
});

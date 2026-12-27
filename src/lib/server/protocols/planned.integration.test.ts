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
import type { Policy } from "../permissions/policy.ts";
import type { Actor } from "../permissions/types.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { createProtocol } from "./create.ts";
import {
	createPlannedFor,
	deletePlannedFor,
	type PlannedDeps,
	plannedProtocolsOf,
} from "./planned.ts";
import { currentSource } from "../protocol-access/document.ts";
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

const SYSTEM: Actor = { kind: "system" };
/** Lets the members of `editors` create and delete protocols. */
const loadPolicy = async () =>
	({
		can: (actor: Actor) => actor.kind === "user" && actor.groups.has("editors"),
	}) as unknown as Policy;
const deps: PlannedDeps = {
	database: db,
	pluginId: "test:planner",
	hooks: noHooks,
	reconcile: async () => {},
	loadPolicy,
};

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
			createPlannedFor(deps, input, SYSTEM),
			createPlannedFor(deps, input, SYSTEM),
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

describe("createPlannedFor with a text", () => {
	it("creates one per call without an origin key, from the given text, and audits the plugin", async () => {
		const typeId = await newType("Text");
		const input = {
			typeId,
			date: DATE,
			frontMatter: { attendees: ["anna"] },
			markdown: "## Imported\n\nFrom a file.\n",
		};
		const first = await createPlannedFor(deps, input, SYSTEM);
		const second = await createPlannedFor(deps, input, SYSTEM);
		expect([first.created, second.created]).toEqual([true, true]);
		expect(second.protocolId).not.toBe(first.protocolId);
		const text = await currentSource(db, first.protocolId);
		expect(text).toBe(
			'---\ndate: 2026-12-24\nattendees: ["anna"]\n---\n\n## Imported\n\nFrom a file.\n',
		);
		const [entry] = await db.query.auditLog.findMany({
			where: { targetId: first.protocolId, action: "core:protocol.created" },
		});
		expect(entry).toMatchObject({
			actorKind: "plugin",
			actorId: "test:planner",
		});
	});
});

describe("deletePlannedFor", () => {
	it("deletes a planned protocol, reconciling its items first", async () => {
		const typeId = await newType("Gone");
		const { protocolId } = await createPlannedFor(
			deps,
			{ typeId, originKey: "gone-1", date: DATE, frontMatter: {}, agenda: [] },
			SYSTEM,
		);
		const reconcile = vi.fn(async () => {});
		const result = await deletePlannedFor(
			{ ...deps, reconcile },
			protocolId,
			SYSTEM,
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
			{ ...deps, reconcile },
			created.id,
			SYSTEM,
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
			deps,
			"00000000-0000-4000-8000-0000000000dd",
			SYSTEM,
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

describe("planned protocols for a user", () => {
	const editor: Actor = {
		kind: "user",
		id: creator!.id,
		groups: new Set(["editors"]),
	};
	const member: Actor = { kind: "user", id: "u-m", groups: new Set() };

	it("are created and deleted by whoever may create and delete protocols", async () => {
		const typeId = await newType("Rights");
		const input = {
			typeId,
			originKey: "rights-1",
			date: DATE,
			frontMatter: {},
			agenda: [],
		};
		await expect(createPlannedFor(deps, input, member)).rejects.toMatchObject({
			status: 403,
		});
		await expect(
			createPlannedFor(deps, input, { kind: "anonymous" }),
		).rejects.toMatchObject({ status: 401 });
		const { protocolId } = await createPlannedFor(deps, input, editor);
		await expect(
			deletePlannedFor(deps, protocolId, member),
		).rejects.toMatchObject({ status: 403 });
		await expect(deletePlannedFor(deps, protocolId, editor)).resolves.toEqual({
			deleted: true,
		});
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
			pluginId: "test:planner",
			hooks: noHooks,
			loadPolicy,
			actor: () => SYSTEM,
			demand: () => {},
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

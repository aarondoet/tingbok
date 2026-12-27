import {
	type DatasetDefinition,
	definePlugin,
	HookAbort,
	type PluginId,
	type ServerContext,
} from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
	type TestPlugin,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { fileURLToPath } from "node:url";
import * as v from "valibot";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/en.json" with { type: "json" };
import manifest from "./manifest.ts";
import { hold, mark, policy, run } from "./schema.ts";
import server from "./server.ts";
import type { RecordToPurge } from "./types.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_retention_", Object.keys(en)),
);

/* What another plugin can do with the retention: hold protocols, object to a purge and hear what was purged. */
const ID = "builtin:retention" as PluginId;
const ARCHIVE = "example:archive";
const OTHER = "example:other";
const SYSTEM = { kind: "system" as const };
const ADMIN = { kind: "user" as const, id: "u-admin" };
const EDITOR = { kind: "user" as const, id: "u-editor" };
const READER = { kind: "user" as const, id: "u-reader" };
const texts = sampleMessages("plugin_example_archive_", [
	"title",
	"description",
	"kept",
]).m;

const contexts = new Map<string, ServerContext>();
const objection = vi.fn<(record: RecordToPurge) => void>();
const heard: [string, unknown][] = [];
const consumer = (id: string, setup: (ctx: ServerContext) => void) =>
	({
		manifest: definePlugin({
			id: id as never,
			version: "1.0.0",
			apiVersion: "^0.0.0",
			title: texts.title as never,
			description: texts.description as never,
			dependencies: { required: { "builtin:retention": "*" } },
		}),
		server: {
			actions: {},
			setup: (ctx: ServerContext) => {
				contexts.set(id, ctx);
				setup(ctx);
			},
		} as never,
	}) as TestPlugin;

const old = Temporal.Now.instant().subtract({ hours: 24 * 400 });
let notes: string[] = [];
const dataset: DatasetDefinition = {
	name: "notes",
	label: Object.assign(() => "notes", {
		key: "notes",
		parts: () => ["notes"],
	}) as never,
	owners: [],
	schemaVersion: 1,
	schema: v.object({}),
	list: async () => ({
		refs: notes.map((id) => ({ id, at: old, owners: {} })),
	}),
	export: async (ids) =>
		notes
			.filter((id) => ids.includes(id))
			.map((id) => ({ id, at: old, owners: {}, data: {} })),
	purge: {
		effect: "delete",
		run: async (ids, { dryRun }) => {
			const gone = notes.filter((id) => ids.includes(id));
			if (!dryRun) notes = notes.filter((id) => !gone.includes(id));
			return gone;
		},
	},
};

const database = await useTestDatabase();
const host: TestHost = await createTestHost({
	plugins: [
		{
			manifest,
			server: server as never,
			migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
		},
		consumer(ARCHIVE, (ctx) => {
			ctx.hooks.before("builtin:retention/record.before-purge", objection);
			for (const event of [
				"records.purged",
				"hold.set",
				"hold.lifted",
			] as const) {
				ctx.hooks.after(`builtin:retention/${event}`, (payload) => {
					heard.push([event, payload]);
				});
			}
		}),
		consumer(OTHER, () => {}),
	],
	database: databaseFromEnv(database.env),
	coreDatasets: [dataset],
	protocols: [
		{ id: "p-1", typeId: "board", publicText: "", internalText: "" },
		{ id: "p-2", typeId: "board", publicText: "", internalText: "" },
	],
	protocolAccess: { edit: ["u-editor"] },
	types: [{ id: "board", name: "Board" }],
	permits: (actor, permission) =>
		permission === "builtin:retention.manage" && actor.id === "u-admin",
});
afterAll(() => host.close());
const db = host.db(ID);

beforeEach(async () => {
	for (const table of [policy, mark, hold, run]) await db.delete(table);
	await host.deliverEvents();
	heard.length = 0;
	objection.mockReset();
	notes = ["n-1", "n-2"];
});

const retention = (id = ARCHIVE) =>
	contexts.get(id)!.plugins.get("builtin:retention")!;
const call = async (name: string, input: Record<string, unknown> = {}) => {
	const { def } = host.action(ID, name)!;
	const parsed = v.parse(def.input, input);
	const answer = await db.transaction((tx) =>
		Promise.resolve(
			def.handler(parsed as never, { db: tx, actor: ADMIN } as never),
		),
	);
	return v.parse(def.output!, answer) as Record<string, unknown>;
};
const remove = (protocolId: string) =>
	host.hooks.run("protocol.delete", { protocolId, typeId: "board" });

describe("the holds of a plugin", () => {
	it("stand beside those of others, and each is lifted on its own", async () => {
		await host.as(SYSTEM, async () => {
			const input = { protocolId: "p-1", reason: " Audit " };
			expect(await retention().isHeld("p-1")).toBe(false);
			expect(await retention().holdSet(input)).toEqual({ held: true });
			expect(await retention().holdSet({ ...input, reason: "x" })).toEqual({
				held: true,
			});
			expect(await retention(OTHER).holdSet(input)).toEqual({ held: true });
			expect(
				await retention().holdSet({ ...input, protocolId: "p-9" }),
			).toEqual({ held: false });
		});
		expect(await call("setHold", { protocolId: "p-1", reason: "Law" })).toEqual(
			{},
		);
		const { holds } = await call("overview");
		expect(holds).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ pluginId: ARCHIVE, reason: "Audit" }),
				expect.objectContaining({ pluginId: OTHER, reason: "Audit" }),
				expect.not.objectContaining({ pluginId: expect.anything() }),
			]),
		);
		expect(holds).toHaveLength(3);

		await host.as(SYSTEM, async () => {
			expect(await retention().holdLift("p-1")).toEqual({ lifted: true });
			expect(await retention().holdLift("p-1")).toEqual({ lifted: false });
			expect(await retention().isHeld("p-1")).toBe(true);
		});
		// An administrator lifts the holds of plugins too.
		expect(
			await call("liftHold", { protocolId: "p-1", pluginId: OTHER }),
		).toEqual({});
		await expect(remove("p-1")).rejects.toThrow(/hold_veto/);
		expect(await call("liftHold", { protocolId: "p-1" })).toEqual({});
		await expect(remove("p-1")).resolves.toBeDefined();

		await host.deliverEvents();
		const own = { protocolId: "p-1", pluginId: ARCHIVE };
		const other = { protocolId: "p-1", pluginId: OTHER };
		expect(heard).toEqual([
			["hold.set", own],
			["hold.set", other],
			["hold.set", { protocolId: "p-1" }],
			["hold.lifted", own],
			["hold.lifted", other],
			["hold.lifted", { protocolId: "p-1" }],
		]);
	});

	it("need the right to manage the retention, or the system level", async () => {
		const input = { protocolId: "p-1", reason: "Audit" };
		for (const actor of [EDITOR, READER, { kind: "anonymous" as const }]) {
			await host.as(actor, async () => {
				await expect(retention().holdSet(input)).rejects.toThrow(
					expect.objectContaining({ name: "AccessDenied" }),
				);
				await expect(retention().holdLift("p-1")).rejects.toThrow(
					expect.objectContaining({ name: "AccessDenied" }),
				);
			});
		}
		await host.as(ADMIN, () => retention().holdSet(input));
		expect((await db.select().from(hold))[0]).toMatchObject({
			pluginId: ARCHIVE,
			createdBy: "u-admin",
		});
		// Whoever may edit the protocol may know that it cannot be deleted.
		expect(await host.as(EDITOR, () => retention().isHeld("p-1"))).toBe(true);
		await expect(
			host.as(READER, () => retention().isHeld("p-1")),
		).rejects.toThrow(expect.objectContaining({ name: "AccessDenied" }));
		await expect(
			host.as(SYSTEM, () => retention().holdSet({ ...input, reason: " " })),
		).rejects.toThrow();
	});
});

describe("a purge", () => {
	const purge = async () => {
		await host.runJob(ID, "run", {});
		await db.update(mark).set({ at: old });
		await host.runJob(ID, "run", {});
	};
	const lastRun = async () => {
		const { runs } = (await call("overview")) as {
			runs: { state: string; counts: Record<string, object> }[];
		};
		return { state: runs[0]!.state, ...runs[0]!.counts["core/notes"] };
	};
	beforeEach(async () => {
		await db.insert(policy).values({ dataset: "core/notes", days: 365 });
	});

	it("keeps a record while a plugin objects, and shows administrators why", async () => {
		objection.mockImplementation(({ dataset: key, recordId }) => {
			if (key === "core/notes" && recordId === "n-1") {
				throw new HookAbort(texts.kept as never);
			}
		});
		await purge();
		expect(notes).toEqual(["n-1"]);
		expect(await lastRun()).toMatchObject({
			state: "done",
			purged: 1,
			failed: 0,
			kept: 1,
		});
		const { marks } = await call("marks", { state: "marked" });
		expect(marks).toEqual([
			expect.objectContaining({
				recordId: "n-1",
				keptBecause: (texts.kept as unknown as () => string)(),
			}),
		]);
		await host.deliverEvents();
		expect(heard).toEqual([
			["records.purged", { dataset: "core/notes", recordIds: ["n-2"] }],
		]);

		// Without the objection the next run purges it.
		objection.mockReset();
		await host.runJob(ID, "run", {});
		expect(notes).toEqual([]);
		expect(await lastRun()).not.toHaveProperty("kept");
	});

	it("keeps the records a plugin could not answer for, and counts them as failed", async () => {
		objection.mockImplementation(({ recordId }) => {
			if (recordId === "n-2") throw new Error("down");
		});
		await purge();
		expect(notes).toEqual(["n-2"]);
		expect(await lastRun()).toMatchObject({
			state: "failed",
			purged: 1,
			failed: 1,
		});
		const { marks } = await call("marks", { state: "marked" });
		expect(marks).toEqual([
			expect.not.objectContaining({ keptBecause: expect.anything() }),
		]);

		// Nothing is purged when every record is kept.
		objection.mockImplementation(() => {
			throw new HookAbort(texts.kept as never);
		});
		await host.runJob(ID, "run", {});
		expect(notes).toEqual(["n-2"]);
		expect(await lastRun()).toMatchObject({
			state: "done",
			purged: 0,
			kept: 1,
		});
	});
});

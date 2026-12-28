vi.mock("../server/jobs/index.ts", () => ({
	jobs: () => ({ enqueue: async () => "job" }),
}));
/*
 * A plugin's actions, routes and events against PostgreSQL, through the instance's own registrations:
 * the remote function `callPluginAction`, the catch-all route and the outbox (the plugin's event reaches
 * the webhook stub through relay and dispatch).
 */
import { NO_OUTBOUND_POLICY } from "#lib/server/http/outbound-policy.ts";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginDb, PluginId } from "@tingbok/plugin-sdk";
import { sql } from "drizzle-orm";
import * as v from "valibot";
import { afterAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../tests/helpers/db.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../tests/helpers/postgres.ts";
import { callRemote } from "../../../tests/helpers/remote-functions.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { startBus, stopBus } from "../server/bus/index.ts";
import { db, startDatabase, stopDatabase } from "../server/db/index.ts";
import { migrateDatabase } from "../server/db/migrate.ts";
import {
	deliverEvent,
	dispatchEvents,
	type EnqueueJobs,
	relayEvent,
} from "../server/outbox/core.ts";
import { outboxHandlers } from "../server/outbox/registry.ts";
import { registerWebhookDeps } from "../server/webhooks/index.ts";
import {
	startPermissions,
	stopPermissions,
} from "../server/permissions/index.ts";
import { callPluginAction } from "../../lib/remote/plugin-actions.remote.ts";
import * as mountPoint from "../../routes/api/v1/plugins/[...path]/+server.ts";
import {
	closePluginPools,
	pluginSchemaName,
	provisionPlugin,
	relayPluginEvents,
	type RecordEvent,
} from "./db.ts";
import { registrations, setActivePlugins } from "./instance.ts";

const { current } = vi.hoisted(() => ({
	current: { config: undefined as unknown },
}));
vi.mock("#lib/server/startup.ts", () => ({ config: () => current.config }));
vi.mock("$app/server", () => import("../../../tests/helpers/app-server.ts"));

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
current.config = config;
await migrateDatabase(config.db);
await startDatabase(config, { log: { info: () => {}, fatal: () => {} } });
// An event of a plugin tells the other instances over the bus.
await startBus(config);
startPermissions(config);
afterAll(async () => {
	stopPermissions();
	await stopBus();
	await closePluginPools();
	await stopDatabase();
});

const TODOS = "builtin:todos" as PluginId;
const SCHEMA = pluginSchemaName(TODOS);
const SIGNED_IN = {
	user: { id: "u1", groups: new Set<string>() },
	i18n: { locale: "en" },
} as never;
const ANON = {} as never;

const folder = mkdtempSync(join(tmpdir(), "tingbok-plugin-actions-"));
mkdirSync(join(folder, "20261207120000_items"));
writeFileSync(
	join(folder, "20261207120000_items", "migration.sql"),
	"CREATE TABLE items (label text PRIMARY KEY);",
);
await provisionPlugin(config, TODOS, folder);

const itemAdded = registrations
	.registrar(TODOS)
	.events.define("item-added", v.object({ label: v.string() }));
const plugin = registrations.registrar(TODOS);
plugin.actions.define("add", {
	input: v.object({ label: v.string() }),
	output: v.object({ label: v.string() }),
	permission: "core:session.manage",
	handler: async (input: { label: string }, { db: tx }: { db: PluginDb }) => {
		// raw-sql: the plugin's own test table
		await tx.execute(sql`INSERT INTO items (label) VALUES (${input.label})`);
		await itemAdded.emit(tx, { label: input.label });
		return { label: input.label };
	},
} as never);
plugin.routes.add({
	method: "GET",
	path: "/items",
	permission: "core:session.manage",
	handler: async (_input: unknown, { db: tx }: { db: PluginDb }) => {
		// raw-sql: the plugin's own test table
		const rows = await tx.execute(sql`SELECT label FROM items ORDER BY label`);
		return (rows as unknown as { label: string }[]).map((row) => row.label);
	},
} as never);
plugin.routes.add({
	method: "POST",
	path: "/hook",
	auth: "token",
	handler: async () => undefined,
} as never);
// A protocol action: the host checks the permission against the protocol the input names.
plugin.actions.define("touch", {
	input: v.object({ protocolId: v.string() }),
	output: v.object({ ok: v.boolean() }),
	permission: "core:protocol.edit",
	protocol: "protocolId",
	handler: async () => ({ ok: true }),
} as never);
setActivePlugins([TODOS]);

const mount = (method: "GET" | "POST", path: string, locals = ANON) => {
	// The route handlers take a request event; the test builds the part they read.
	const url = new URL(`http://localhost/api/v1/plugins/${path}`);
	return {
		params: { path },
		url,
		request: new Request(url, { method }),
		getClientAddress: () => "203.0.113.7",
		locals,
	} as unknown as Parameters<typeof mountPoint.GET>[0];
};

describe("callPluginAction", () => {
	it("refuses a call with invalid input as invalid input", async () => {
		await expect(
			callRemote(callPluginAction, { plugin: "not a plugin", name: "add" }),
		).rejects.toMatchObject({ status: 400 });
	});

	it("runs the action in the plugin's transaction, with its own schema", async () => {
		await expect(
			callRemote(
				callPluginAction,
				{ plugin: TODOS, name: "add", input: { label: "milk" } },
				{ locals: SIGNED_IN },
			),
		).resolves.toEqual({ label: "milk" });
		const rows = await database.sql.unsafe(
			`SELECT label FROM "${SCHEMA}".items`,
		);
		expect(rows.map((row) => row.label)).toEqual(["milk"]);
	});

	it("refuses a protocol action on a protocol that does not exist, before its handler runs", async () => {
		await expect(
			callRemote(
				callPluginAction,
				{
					plugin: TODOS,
					name: "touch",
					input: { protocolId: "00000000-0000-4000-8000-000000000000" },
				},
				{ locals: SIGNED_IN },
			),
		).rejects.toMatchObject({ status: 403 });
		await expect(
			callRemote(callPluginAction, {
				plugin: TODOS,
				name: "touch",
				input: { protocolId: "00000000-0000-4000-8000-000000000000" },
			}),
		).rejects.toMatchObject({ status: 401 });
	});

	it("checks the action's permission before it runs", async () => {
		await expect(
			callRemote(callPluginAction, {
				plugin: TODOS,
				name: "add",
				input: { label: "eggs" },
			}),
		).rejects.toMatchObject({ status: 401 });
		const rows = await database.sql.unsafe(
			`SELECT label FROM "${SCHEMA}".items`,
		);
		expect(rows.map((row) => row.label)).toEqual(["milk"]);
	});
});

describe("plugin routes", () => {
	it("answers a permission route with the signed-in user's view", async () => {
		const response = await mountPoint.GET(
			mount("GET", "builtin/todos/items", SIGNED_IN),
		);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual(["milk"]);
	});

	it("answers 404 for a path no route of the plugin matches", async () => {
		await expect(
			mountPoint.GET(mount("GET", "builtin/todos/nothing", SIGNED_IN)),
		).rejects.toMatchObject({
			status: 404,
		});
		await expect(
			mountPoint.GET(mount("GET", "builtin/unknown", SIGNED_IN)),
		).rejects.toMatchObject({
			status: 404,
		});
	});

	it("requires a token on a token route, and refuses a token that matches no key", async () => {
		const response = await mountPoint.POST(mount("POST", "builtin/todos/hook"));
		expect(response.status).toBe(401);
		const presented = {
			...mount("POST", "builtin/todos/hook"),
			getClientAddress: () => "203.0.113.7",
			request: new Request(
				"http://localhost/api/v1/plugins/builtin/todos/hook",
				{
					method: "POST",
					headers: { authorization: "Bearer not-a-token" },
				},
			),
		};
		const rejected = await mountPoint.POST(presented);
		expect(rejected.status).toBe(401);
	});

	it("answers 404 to the methods without a route, and to a path without a plugin name", async () => {
		await expect(
			mountPoint.PUT(mount("POST", "builtin/todos/items", SIGNED_IN)),
		).rejects.toMatchObject({ status: 404 });
		await expect(
			mountPoint.PATCH(mount("POST", "builtin/todos/items", SIGNED_IN)),
		).rejects.toMatchObject({ status: 404 });
		await expect(
			mountPoint.DELETE(mount("POST", "builtin/todos/items", SIGNED_IN)),
		).rejects.toMatchObject({ status: 404 });
		await expect(
			mountPoint.GET(mount("GET", "builtin", SIGNED_IN)),
		).rejects.toMatchObject({ status: 404 });
		await expect(
			mountPoint.GET(mount("GET", "Builtin:Todos/items", SIGNED_IN)),
		).rejects.toMatchObject({ status: 404 });
	});
});

describe("plugin events", () => {
	it("reach the webhook handler through the relay and the dispatcher, which acknowledges them without an endpoint", async () => {
		await callRemote(
			callPluginAction,
			{ plugin: TODOS, name: "add", input: { label: "bread" } },
			{ locals: SIGNED_IN },
		);
		const jobs = { enqueue: async () => null } as unknown as EnqueueJobs;
		const clock = () => Temporal.Now.instant();
		const record: RecordEvent = (tx, event) => relayEvent(tx, event, jobs);
		registerWebhookDeps(() => ({
			database: db(),
			jobs,
			hooks: { run: async () => undefined } as never,
			clock,
			settingsKey: new Uint8Array(32),
			policy: NO_OUTBOUND_POLICY,
			publicUrl: "https://example.org",
		}));
		await relayPluginEvents(db(), record);
		await dispatchEvents({
			database: db(),
			handlers: outboxHandlers,
			jobs,
			clock,
		});
		const delivery = await db().query.outboxDelivery.findFirst({
			where: { handler: "core:webhooks", state: "pending" },
		});
		expect(delivery).toBeDefined();
		await deliverEvent(
			{ database: db(), handlers: outboxHandlers, clock },
			delivery!.id,
			{
				attempt: 0,
				final: false,
			},
		);
		const after = await db().query.outboxDelivery.findFirst({
			where: { id: delivery!.id },
		});
		expect(after?.state).toBe("delivered");
	});
});

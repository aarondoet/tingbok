import { randomBytes, randomUUID } from "node:crypto";
import * as v from "valibot";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { configFor } from "../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../server/config.ts";
import { connect } from "../server/db/client.ts";
import { migrateDatabase } from "../server/db/migrate.ts";
import { meetingType } from "../server/db/schema/meeting-types.ts";
import { pluginSetting } from "../server/db/schema/plugin-setting.ts";
import { openSecret } from "./settings-secrets.ts";
import {
	createSettings,
	issuesOf,
	SettingsStoredError,
	SettingsTypeNotFoundError,
	SettingsValidationError,
} from "./settings.ts";
import { SettingsSchemaError } from "@tingbok/plugin-sdk/runtime";
import { REDACTED } from "../server/audit/redact.ts";

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 8);
afterAll(close);

const PLUGIN = "builtin:mail" as const;
const key = randomBytes(32);

const schemas = {
	global: v.object({
		host: v.pipe(v.string(), v.minLength(1)),
		port: v.optional(
			v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(65535)),
			587,
		),
		smtp: v.object({
			user: v.string(),
			password: v.optional(v.pipe(v.string(), v.metadata({ secret: true }))),
		}),
		apiToken: v.optional(v.pipe(v.string(), v.metadata({ secret: true }))),
	}),
	user: v.object({
		notify: v.boolean(),
		token: v.optional(v.pipe(v.string(), v.metadata({ secret: true }))),
	}),
	meetingType: v.object({
		recipients: v.array(v.string()),
		password: v.optional(v.pipe(v.string(), v.metadata({ secret: true }))),
	}),
};

let events: { name: string; payload: unknown }[] = [];
let published: string[] = [];
const fired: unknown[] = [];
const store = createSettings({
	database: db,
	key,
	cache: { cached: (_key, loader) => loader() },
	publish: async (_tx, topic) => {
		published.push(topic);
	},
	emit: async (_tx, event) => {
		events.push(event);
		return "event-id";
	},
	fire: async (_tx, payload) => {
		fired.push(payload);
	},
});
const settings = store.forPlugin(PLUGIN, schemas);
const actor = { kind: "user", id: "admin-1" } as const;

async function auditRows() {
	return db.query.auditLog.findMany({
		where: { action: "core:settings.changed" },
	});
}

async function storedGlobal(): Promise<unknown> {
	const row = await db.query.pluginSetting.findFirst({
		where: { pluginId: PLUGIN, scope: "global", scopeId: "" },
	});
	return row?.value;
}

beforeEach(() => {
	events = [];
	published = [];
	fired.length = 0;
});

describe("global scope", () => {
	it("fails to read until a required value is stored, and gives an empty view before", async () => {
		await expect(settings.global.get()).rejects.toThrow();
		expect(await settings.global.view()).toEqual({ values: {}, secrets: [] });
	});

	it("stores values and returns them decrypted to server code", async () => {
		await settings.global.set(
			{
				host: "smtp.example",
				smtp: { user: "ann", password: "p1" },
				apiToken: "tok",
			},
			{ actor },
		);
		expect(await settings.global.get()).toEqual({
			host: "smtp.example",
			port: 587,
			smtp: { user: "ann", password: "p1" },
			apiToken: "tok",
		});
	});

	it("keeps secrets off the client: the view names them and holds no value", async () => {
		const view = await settings.global.view();
		expect(view.secrets).toEqual(["smtp.password", "apiToken"]);
		expect(JSON.stringify(view)).not.toContain('"p1"');
		expect(JSON.stringify(view)).not.toContain('"tok"');
		expect(view.values).toEqual({
			host: "smtp.example",
			port: 587,
			smtp: { user: "ann" },
		});
	});

	it("stores secrets encrypted with the key and their place", async () => {
		const stored = (await storedGlobal()) as Record<string, unknown>;
		expect(JSON.stringify(stored)).not.toContain('"p1"');
		const sealed = (stored.smtp as { password: string }).password;
		expect(openSecret(key, sealed, `${PLUGIN}|global||smtp.password`)).toBe(
			"p1",
		);
		expect(() =>
			openSecret(key, sealed, `${PLUGIN}|user|a|smtp.password`),
		).toThrow();
	});

	it("keeps a blank secret, leaves an unnamed value alone, and clears an optional one with null", async () => {
		await settings.global.set(
			{ smtp: { user: "bo", password: "" } },
			{ actor },
		);
		expect((await settings.global.get()).smtp).toEqual({
			user: "bo",
			password: "p1",
		});
		await settings.global.set({ apiToken: null }, { actor });
		expect(await settings.global.get()).not.toHaveProperty("apiToken");
		expect((await settings.global.view()).secrets).toEqual(["smtp.password"]);
	});

	it("lets the plugin write a custom setting that the generated form may not", async () => {
		const own = store.forPlugin("builtin:custom", {
			global: v.object({
				rules: v.optional(
					v.pipe(v.array(v.string()), v.metadata({ custom: true })),
					[],
				),
			}),
		});
		await expect(
			own.global.set({ rules: ["form"] }, { actor, generated: true }),
		).rejects.toMatchObject({
			issues: [{ path: "rules", message: "not a setting of this scope" }],
		});
		await own.global.set({ rules: ["panel"] }, { actor });
		expect(await own.global.get()).toEqual({ rules: ["panel"] });
		events = [];
		fired.length = 0;
	});

	it("rejects an invalid value and an unknown key, and writes nothing", async () => {
		const before = await auditRows();
		await expect(settings.global.set({ port: 0 }, { actor })).rejects.toThrow(
			SettingsValidationError,
		);
		await expect(settings.global.set({ host: "" }, { actor })).rejects.toThrow(
			SettingsValidationError,
		);
		await expect(
			settings.global.set({ nope: 1 } as never, { actor }),
		).rejects.toMatchObject({
			issues: [{ path: "nope", message: "not a setting of this scope" }],
		});
		expect((await settings.global.get()).port).toBe(587);
		expect(await auditRows()).toHaveLength(before.length);
		expect(events).toEqual([]);
	});

	it("changes nothing for an unchanged patch: no audit entry, event or message", async () => {
		await settings.global.set({ host: "smtp.example" }, { actor });
		expect(events).toEqual([]);
		expect(published).toEqual([]);
	});

	it("writes an audit entry without secret values, and emits one event and one invalidation", async () => {
		await settings.global.set(
			{ host: "smtp2.example", smtp: { user: "ann", password: "new-secret" } },
			{ actor, request: { ip: "10.0.0.1", userAgent: "test" } },
		);
		const entries = await auditRows();
		const latest = entries.at(-1)!;
		expect(latest).toMatchObject({
			actorKind: "user",
			actorId: "admin-1",
			targetKind: "plugin",
			targetId: PLUGIN,
			ip: "10.0.0.1",
		});
		expect(JSON.stringify(latest.metadata)).not.toContain("new-secret");
		expect(latest.metadata).toMatchObject({
			scope: "global",
			changed: ["host", "smtp"],
			before: {
				host: "smtp.example",
				smtp: { user: "bo", password: REDACTED },
			},
			after: {
				host: "smtp2.example",
				smtp: { user: "ann", password: REDACTED },
			},
		});
		expect(events).toEqual([
			{
				name: `${PLUGIN}/settings.changed`,
				payload: { scope: "global", changed: ["host", "smtp"] },
			},
		]);
		expect(published).toEqual([`settings:${PLUGIN}:global:`]);
	});

	it("fires the settings.changed hook with the names of the changed keys, and not for a write that changes nothing", async () => {
		await settings.global.set({ host: "fire.example" }, { actor });
		expect(fired).toEqual([
			{ pluginId: PLUGIN, scope: "global", changed: ["host"] },
		]);
		await settings.global.set({ host: "fire.example" }, { actor });
		expect(fired).toHaveLength(1);
	});

	it("keeps concurrent writes to different fields", async () => {
		await Promise.all([
			settings.global.set({ host: "a.example" }, { actor }),
			settings.global.set({ smtp: { user: "cy", password: "p3" } }, { actor }),
		]);
		const value = await settings.global.get();
		expect(value.smtp).toEqual({ user: "cy", password: "p3" });
		expect(value.host).toBe("a.example");
	});

	it("refuses a stored value that no longer matches the schema", async () => {
		const other = store.forPlugin(PLUGIN, {
			global: v.object({
				host: v.pipe(v.string(), v.minLength(1)),
				smtp: v.object({ user: v.number() }),
			}),
		});
		await expect(other.global.get()).rejects.toThrow(SettingsStoredError);
	});

	it("refuses a plugin schema with an unsupported kind", () => {
		expect(() =>
			store.forPlugin(PLUGIN, { global: v.object({ when: v.date() }) }),
		).toThrow(SettingsSchemaError);
	});
});

describe("user scope", () => {
	it("keeps one user's values apart from another's", async () => {
		await settings
			.user("u1")
			.set(
				{ notify: true, token: "t-u1" },
				{ actor: { kind: "user", id: "u1" } },
			);
		await settings
			.user("u2")
			.set({ notify: false }, { actor: { kind: "user", id: "u2" } });
		expect(await settings.user("u1").get()).toEqual({
			notify: true,
			token: "t-u1",
		});
		expect(await settings.user("u2").get()).toEqual({ notify: false });
		expect(await settings.user("u2").view()).toEqual({
			values: { notify: false },
			secrets: [],
		});
		expect(events.at(-1)).toEqual({
			name: `${PLUGIN}/settings.changed`,
			payload: { scope: "user", scopeId: "u2", changed: ["notify"] },
		});
	});
});

async function newType(): Promise<string> {
	const suffix = randomUUID().slice(0, 8);
	const [row] = await db
		.insert(meetingType)
		.values({ name: `Type ${suffix}`, shortName: `t${suffix}` })
		.returning({ id: meetingType.id });
	return row!.id;
}

describe("meeting-type scope", () => {
	it("refuses a meeting type that does not exist", async () => {
		const missing = "018f5b0e-0000-7000-8000-000000000000";
		await expect(
			settings.type(missing).set({ recipients: [] }, { actor }),
		).rejects.toThrow(SettingsTypeNotFoundError);
		expect(await settings.type(missing).view()).toEqual({
			values: {},
			secrets: [],
		});
	});

	it("stores each plugin's settings for a type in the type's row", async () => {
		const typeId = await newType();
		await settings
			.type(typeId)
			.set({ recipients: ["a@x", "b@x"], password: "tp" }, { actor });
		expect(await settings.type(typeId).get()).toEqual({
			recipients: ["a@x", "b@x"],
			password: "tp",
		});
		expect(await settings.type(typeId).view()).toEqual({
			values: { recipients: ["a@x", "b@x"] },
			secrets: ["password"],
		});
		const [row] = await db
			.select({ config: meetingType.pluginConfig })
			.from(meetingType)
			.where(eq(meetingType.id, typeId));
		const stored = (row!.config as Record<string, { password: string }>)[
			PLUGIN
		]!;
		expect(stored.password).not.toBe("tp");
		expect(stored.password.startsWith("v1:")).toBe(true);
		expect(events.at(-1)).toEqual({
			name: `${PLUGIN}/settings.changed`,
			payload: {
				scope: "meetingType",
				scopeId: typeId,
				changed: ["recipients", "password"],
			},
		});
		expect(published.at(-1)).toBe(`settings:${PLUGIN}:meetingType:${typeId}`);
	});

	it("keeps another plugin's settings for the same type", async () => {
		const typeId = await newType();
		await settings.type(typeId).set({ recipients: ["a@x"] }, { actor });
		const other = store.forPlugin("builtin:people", {
			meetingType: v.object({ count: v.optional(v.number(), 3) }),
		});
		expect(await other.type(typeId).get()).toEqual({ count: 3 });
		await other.type(typeId).set({ count: 5 }, { actor });
		expect(await settings.type(typeId).get()).toEqual({ recipients: ["a@x"] });
	});

	it("gives a plugin without a meeting-type schema no values", async () => {
		const typeId = await newType();
		const bare = store.forPlugin("builtin:bare", {});
		expect(await bare.type(typeId).get()).toEqual({});
		await expect(
			bare.type(typeId).set({ anything: 1 } as never, { actor }),
		).rejects.toThrow(SettingsValidationError);
	});
});

describe("validation messages", () => {
	it("names a root issue with the empty path and maps the paths of nested issues", () => {
		expect(issuesOf([{ message: "m" } as v.BaseIssue<unknown>])).toEqual([
			{ path: "", message: "m" },
		]);
		expect(
			new SettingsValidationError([{ path: "", message: "bad" }]).message,
		).toContain("(root): bad");
	});
});

describe("ids of sealed values", () => {
	it("refuses a sealed value moved into another row", async () => {
		const typeId = await newType();
		await settings
			.type(typeId)
			.set({ recipients: [], password: "moved" }, { actor });
		const [row] = await db
			.select({ config: meetingType.pluginConfig })
			.from(meetingType)
			.where(eq(meetingType.id, typeId));
		const sealed = (row!.config as Record<string, { password: string }>)[
			PLUGIN
		]!.password;
		await db.insert(pluginSetting).values({
			pluginId: PLUGIN,
			scope: "user",
			scopeId: "moved-user",
			value: { notify: false, token: sealed },
		});
		await expect(settings.user("moved-user").get()).rejects.toThrow();
	});
});

describe("concurrency and failures", () => {
	it("lets a failed write leave nothing behind", async () => {
		const failing = createSettings({
			database: db,
			key,
			cache: { cached: (_k, loader) => loader() },
			publish: async () => {
				throw new Error("bus down");
			},
			emit: async () => "id",
			fire: async () => undefined,
		}).forPlugin("builtin:flaky", {
			global: v.object({ n: v.optional(v.number(), 1) }),
		});
		await expect(failing.global.set({ n: 2 }, { actor })).rejects.toThrow(
			"bus down",
		);
		expect(await failing.global.get()).toEqual({ n: 1 });
	});
});

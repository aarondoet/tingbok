import * as v from "valibot";
import { describe, expect, it } from "vitest";
import type { PluginId } from "../plugin/id.ts";
import type { PluginManifest } from "../plugin/manifest.ts";
import { SettingsSchemaError } from "../runtime/settings-schema.ts";
import {
	databaseFromEnv,
	type LogEntry,
	memorySettings,
	recordingLogger,
} from "./host.ts";

const ID = "fixture:memory" as PluginId;
const actor = { actor: { kind: "plugin" as const, id: ID } };

describe("databaseFromEnv", () => {
	const env = {
		DB_HOST: "db.internal",
		DB_PORT: "5433",
		DB_NAME: "tingbok_test_1",
		DB_USER: "tingbok",
		DB_PASSWORD: "secret",
	};

	it("reads the repository's DB_* variables, without SSL by default", () => {
		expect(databaseFromEnv(env)).toEqual({
			host: "db.internal",
			port: 5433,
			database: "tingbok_test_1",
			user: "tingbok",
			password: "secret",
			ssl: false,
		});
	});

	it("maps DB_SSL as the app does", () => {
		expect(databaseFromEnv({ ...env, DB_SSL: "off" }).ssl).toBe(false);
		expect(databaseFromEnv({ ...env, DB_SSL: "no-verify" }).ssl).toEqual({
			rejectUnauthorized: false,
		});
		expect(databaseFromEnv({ ...env, DB_SSL: "verify" }).ssl).toBe(true);
	});

	it("names the variable that is missing or empty", () => {
		expect(() => databaseFromEnv({ ...env, DB_HOST: undefined })).toThrow(
			"databaseFromEnv: DB_HOST is not set",
		);
		expect(() => databaseFromEnv({ ...env, DB_NAME: "" })).toThrow(
			"databaseFromEnv: DB_NAME is not set",
		);
	});
});

describe("recordingLogger", () => {
	it("records a line of text, and a line of fields with its message", () => {
		const entries: LogEntry[] = [];
		const logger = recordingLogger(entries);
		logger.info("started");
		logger.warn({ plugin: ID }, "careful");
		expect(entries).toEqual([
			{ level: "info", details: undefined, message: "started" },
			{ level: "warn", details: { plugin: ID }, message: "careful" },
		]);
	});

	it("records fields without a message as an empty message, and maps every level", () => {
		const entries: LogEntry[] = [];
		const logger = recordingLogger(entries);
		// The logger's methods accept fields alone; the recorder keeps them.
		(logger.error as (fields: object) => void)({ code: 7 });
		logger.fatal("down");
		logger.debug("detail");
		logger.trace("deeper");
		expect(entries.map((entry) => entry.level)).toEqual([
			"error",
			"error",
			"debug",
			"debug",
		]);
		expect(entries[0]).toEqual({
			level: "error",
			details: { code: 7 },
			message: "",
		});
	});

	it("returns itself from child, so a child's lines are recorded too", () => {
		const entries: LogEntry[] = [];
		const logger = recordingLogger(entries);
		logger.child({ component: "test" }).info("from a child");
		expect(entries).toHaveLength(1);
	});
});

describe("memorySettings", () => {
	const schema = v.object({
		greeting: v.pipe(v.string(), v.title("greeting")),
		count: v.optional(v.number()),
	});

	it("validates the global values with the global schema, and applies patches", async () => {
		const manifest = {
			id: ID,
			version: "1.0.0",
			settings: { global: schema },
		} as unknown as PluginManifest;
		const store = memorySettings(ID, manifest, { greeting: "hi" });
		expect(await store.global.get()).toEqual({ greeting: "hi" });
		await store.global.set({ greeting: "hello", count: 2 }, actor);
		expect(await store.global.get()).toEqual({ greeting: "hello", count: 2 });
		await store.global.set({ count: null }, actor);
		expect(await store.global.get()).toEqual({ greeting: "hello" });
	});

	it("rejects stored values the schema refuses, naming the field", async () => {
		const manifest = {
			id: ID,
			version: "1.0.0",
			settings: { global: schema },
		} as unknown as PluginManifest;
		const store = memorySettings(ID, manifest, { greeting: 5 });
		const failed = await store.global.get().catch((error: unknown) => error);
		expect(failed).toBeInstanceOf(SettingsSchemaError);
		expect((failed as SettingsSchemaError).issues[0]?.path).toBe("greeting");
	});

	it("keeps the values of a plugin that declares no schema for a scope", async () => {
		const manifest = { id: ID, version: "1.0.0" } as PluginManifest;
		const store = memorySettings(ID, manifest, { anything: true });
		expect(await store.global.get()).toEqual({ anything: true });
		await store.global.set({ anything: false }, actor);
		expect(await store.global.get()).toEqual({ anything: true });
	});

	it("keeps one scope per user and per meeting type, each validated by its schema", async () => {
		const manifest = {
			id: ID,
			version: "1.0.0",
			settings: { user: schema, meetingType: schema },
		} as unknown as PluginManifest;
		const store = memorySettings(ID, manifest, {});
		// A new user starts empty, which the schema refuses until a value is set.
		await expect(store.user("ann").get()).rejects.toBeInstanceOf(
			SettingsSchemaError,
		);
		await store.user("ann").set({ greeting: "ann" }, actor);
		expect(await store.user("ann").get()).toEqual({ greeting: "ann" });
		expect(store.user("ann")).toBe(store.user("ann"));
		expect(store.user("bob")).not.toBe(store.user("ann"));
		await store.type("standup").set({ greeting: "team" }, actor);
		expect(await store.type("standup").get()).toEqual({ greeting: "team" });
		expect(store.type("standup")).toBe(store.type("standup"));
	});
});

describe("memorySettings with a refusal of the whole object", () => {
	it("reports the refusal with an empty path, since no field is named", async () => {
		const schema = v.pipe(
			v.object({ greeting: v.string() }),
			v.check(() => false, "closed"),
		);
		const manifest = {
			id: ID,
			version: "1.0.0",
			settings: { global: schema },
		} as unknown as PluginManifest;
		const store = memorySettings(ID, manifest, { greeting: "hi" });
		const failed = await store.global.get().catch((error: unknown) => error);
		expect(failed).toBeInstanceOf(SettingsSchemaError);
		expect((failed as SettingsSchemaError).issues).toEqual([
			{ path: "", message: "closed" },
		]);
	});
});

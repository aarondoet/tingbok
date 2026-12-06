import type { PluginId } from "@tingbok/plugin-sdk";
import { describe, expect, it } from "vitest";
import {
	MIGRATIONS_TABLE,
	OUTBOX_TABLE,
	PLUGIN_RELAY_CRON,
	PLUGIN_RELAY_JOB,
	pluginDbJobs,
	pluginLockKey,
	pluginPassword,
	pluginSchemaName,
} from "./db.ts";

const KEY = new Uint8Array(32).fill(7);

describe("pluginSchemaName", () => {
	it("names the schema and the login role after the plugin id", () => {
		expect(pluginSchemaName("builtin:calendar")).toBe(
			"plugin_builtin_calendar",
		);
		expect(pluginSchemaName("acme:lists-v2")).toBe("plugin_acme_lists-v2");
	});

	it("rejects an id that is not namespace:name", () => {
		expect(() => pluginSchemaName("calendar" as PluginId)).toThrow(
			/Invalid plugin id/,
		);
		expect(() => pluginSchemaName("Builtin:calendar")).toThrow(
			/Invalid plugin id/,
		);
	});

	it("rejects a name too long for a PostgreSQL identifier", () => {
		const id = `ns:${"a".repeat(60)}`;
		expect(() => pluginSchemaName(id as `${string}:${string}`)).toThrow(
			/too long/,
		);
	});
});

describe("pluginPassword", () => {
	it("is deterministic for a key and an id", () => {
		expect(pluginPassword(KEY, "builtin:calendar")).toBe(
			pluginPassword(KEY, "builtin:calendar"),
		);
	});

	it("differs per plugin and per settings key", () => {
		const password = pluginPassword(KEY, "builtin:calendar");
		expect(pluginPassword(KEY, "builtin:people")).not.toBe(password);
		expect(
			pluginPassword(new Uint8Array(32).fill(8), "builtin:calendar"),
		).not.toBe(password);
	});

	it("is URL-safe base64 of 32 bytes, so it needs no escaping in DDL", () => {
		const password = pluginPassword(KEY, "builtin:calendar");
		expect(password).toMatch(/^[A-Za-z0-9_-]+$/);
		expect(Buffer.from(password, "base64url")).toHaveLength(32);
	});
});

describe("pluginLockKey", () => {
	it("is a deterministic 64-bit key per plugin", () => {
		expect(pluginLockKey("builtin:calendar")).toBe(
			pluginLockKey("builtin:calendar"),
		);
		expect(pluginLockKey("builtin:calendar")).not.toBe(
			pluginLockKey("builtin:people"),
		);
		expect(BigInt(pluginLockKey("builtin:calendar"))).toBeGreaterThan(
			-(2n ** 63n) - 1n,
		);
	});
});

describe("pluginDbJobs", () => {
	it("schedules the relay every minute as a keyed job", async () => {
		const [job] = await pluginDbJobs();
		expect(job).toMatchObject({
			name: PLUGIN_RELAY_JOB,
			keyed: true,
			schedule: { cron: PLUGIN_RELAY_CRON },
		});
	});

	it("the relay runs against the started database", async () => {
		const [job] = await pluginDbJobs();
		await expect(job!.handler({}, { attempt: 0 } as never)).rejects.toThrow(
			/startDatabase/,
		);
	});
});

describe("the host-managed names", () => {
	it("are fixed, so the relay and the privileges agree on them", () => {
		expect(OUTBOX_TABLE).toBe("_outbox");
		expect(MIGRATIONS_TABLE).toBe("_migrations");
	});
});

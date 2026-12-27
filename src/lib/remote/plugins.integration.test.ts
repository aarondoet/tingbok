/*
 * The plugin admin's remote functions: who may call them, and the typed refusals of an unknown
 * plugin. Enabling a bundled plugin needs bundled plugins, which this build does not contain; the
 * end-to-end journey covers that path with the sample fixture.
 */
import { isHttpError } from "@sveltejs/kit";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as v from "valibot";
import { configFor } from "../../../tests/helpers/db.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../tests/helpers/postgres.ts";
import { submitForm } from "../../../tests/helpers/remote-functions.ts";
import { migrateDatabase } from "../server/db/migrate.ts";
import { startBus, stopBus } from "../server/bus/index.ts";
import { startDatabase, stopDatabase } from "../server/db/index.ts";
import { startJobs, stopJobs } from "../server/jobs/index.ts";
import {
	startPermissions,
	stopPermissions,
} from "../server/permissions/index.ts";
import { startStorage } from "../server/storage/index.ts";
import { closePluginPools, provisionPlugin } from "#lib/plugin-runtime/db.ts";
import { startPluginActivation } from "#lib/plugin-runtime/live.ts";
import {
	disablePlugin,
	enablePlugin,
	PluginCommandError,
} from "#lib/plugin-runtime/admin.ts";
import { callRemote } from "../../../tests/helpers/remote-functions.ts";
import { allAdminSettings } from "#lib/plugin-runtime/admin-settings.ts";
import { bundled } from "#lib/plugin-runtime/bundled.ts";
import { settingsStore } from "#lib/plugin-runtime/settings-instance.ts";
import { db } from "#lib/server/db/index.ts";
import { pluginState } from "#lib/server/db/schema/index.ts";
import {
	enable,
	disable,
	purge,
	saveGlobalSettings,
} from "./plugins.remote.ts";

const { current } = vi.hoisted(() => ({
	current: { config: undefined as unknown },
}));
vi.mock("#lib/server/startup.ts", () => ({ config: () => current.config }));
vi.mock("$app/server", () => import("../../../tests/helpers/app-server.ts"));
// The real commands, which a test can answer for: a failure, or the success of a plugin this build
// does not contain.
vi.mock("#lib/plugin-runtime/admin.ts", async (importOriginal) => {
	const actual =
		await importOriginal<typeof import("#lib/plugin-runtime/admin.ts")>();
	return {
		...actual,
		enablePlugin: vi.fn(actual.enablePlugin),
		disablePlugin: vi.fn(actual.disablePlugin),
	};
});

// A bundled plugin that declares global settings, so the settings command has a schema to validate with.
vi.mock("#lib/plugin-runtime/bundled.ts", async (importOriginal) => {
	const actual =
		await importOriginal<typeof import("#lib/plugin-runtime/bundled.ts")>();
	const v = await import("valibot");
	return {
		...actual,
		bundled: [
			{
				id: "fixture:settings",
				sourceId: 1,
				manifest: {
					id: "fixture:settings",
					version: "1.0.0",
					settings: {
						global: v.object({
							greeting: v.pipe(v.string(), v.minLength(1)),
						}),
					},
				},
			},
			// A bundled plugin without settings: its settings command has no schema, so any key is refused.
			{
				id: "fixture:plain",
				sourceId: 2,
				manifest: { id: "fixture:plain", version: "1.0.0" },
			},
		],
	};
});

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
current.config = config;
const silent = {
	info: () => {},
	warn: () => {},
	error: () => {},
	fatal: () => {},
};

beforeAll(async () => {
	await migrateDatabase(config.db);
	await startDatabase(config, { log: silent as never });
	await startBus(config, { log: silent as never });
	startPermissions(config);
	await startStorage(config, { log: silent as never });
	await startJobs(config, { log: silent as never });
	await startPluginActivation();
});

afterAll(async () => {
	await stopJobs();
	stopPermissions();
	await closePluginPools();
	await stopBus();
	await stopDatabase();
});

const admin = {
	user: {
		id: "00000000-0000-4000-8000-0000000000a1",
		name: "Ada",
		email: "ada@example.org",
		locale: "en",
		groups: new Set([config.auth.groups.adminGroup]),
	},
	session: { id: "00000000-0000-4000-8000-0000000000a2" },
};
const member = {
	user: {
		id: "00000000-0000-4000-8000-0000000000b1",
		name: "Max",
		email: "max@example.org",
		locale: "en",
		groups: new Set(["member"]),
	},
	session: { id: "00000000-0000-4000-8000-0000000000b2" },
};

/** The typed error a call throws (its `code`), or undefined when it does not throw. */
async function codeOf(promise: Promise<unknown>): Promise<unknown> {
	try {
		await promise;
	} catch (error) {
		if (isHttpError(error)) return (error.body as { code?: string }).code;
		throw error;
	}
	return undefined;
}

describe("plugin admin remote functions", () => {
	it("refuses an anonymous visitor before anything is read or changed", async () => {
		expect(
			await codeOf(
				submitForm(enable, { id: "fixture:alpha" }).then(() => undefined),
			),
		).toBe("unauthenticated");
		expect(
			await codeOf(
				submitForm(disable, { id: "fixture:alpha" }).then(() => undefined),
			),
		).toBe("unauthenticated");
		expect(
			await codeOf(
				submitForm(purge, { id: "fixture:alpha" }).then(() => undefined),
			),
		).toBe("unauthenticated");
	});

	it("refuses a signed-in member who is not an admin", async () => {
		const options = { locals: member };
		expect(
			await codeOf(
				submitForm(enable, { id: "fixture:alpha" }, options).then(
					() => undefined,
				),
			),
		).toBe("forbidden");
	});

	it("names an unknown plugin as not found, for every change", async () => {
		const options = { locals: admin };
		expect(
			await codeOf(
				submitForm(enable, { id: "fixture:unknown" }, options).then(
					() => undefined,
				),
			),
		).toBe("plugin-not-found");
		expect(
			await codeOf(
				submitForm(disable, { id: "fixture:unknown" }, options).then(
					() => undefined,
				),
			),
		).toBe("plugin-not-found");
		expect(
			await codeOf(
				submitForm(purge, { id: "fixture:unknown" }, options).then(
					() => undefined,
				),
			),
		).toBe("plugin-not-found");
	});

	it("refuses a malformed id as not found, not as a crash", async () => {
		expect(
			await codeOf(
				submitForm(enable, { id: "not an id" }, { locals: admin }).then(
					() => undefined,
				),
			),
		).toBe("plugin-not-found");
	});

	it("lets an unexpected failure of a command through, unchanged", async () => {
		vi.mocked(enablePlugin).mockRejectedValueOnce(new Error("database gone"));
		await expect(
			submitForm(enable, { id: "fixture:alpha" }, { locals: admin }),
		).rejects.toThrow("database gone");
	});

	it("answers with the reason of the plugin that refuses the change, and passes the admin's insisting on", async () => {
		const refusal = () =>
			new PluginCommandError("hook-aborted", [], [], "Not on a Sunday");
		vi.mocked(enablePlugin).mockRejectedValueOnce(refusal());
		await expect(
			submitForm(enable, { id: "fixture:settings" }, { locals: admin }),
		).rejects.toMatchObject({
			status: 409,
			body: { code: "hook-aborted", message: "Not on a Sunday" },
		});
		vi.mocked(disablePlugin).mockRejectedValueOnce(refusal());
		const answer = await submitForm(
			disable,
			{ id: "fixture:settings" },
			{ locals: admin },
		);
		expect(answer).toMatchObject({ result: { refused: "Not on a Sunday" } });
		expect(vi.mocked(disablePlugin).mock.lastCall![1]).toMatchObject({
			force: false,
		});
		vi.mocked(disablePlugin).mockResolvedValueOnce({ epoch: 2, cascade: [] });
		await expect(
			submitForm(
				disable,
				{ id: "fixture:settings", force: "yes" },
				{ locals: admin },
			),
		).rejects.toMatchObject({ status: 303 });
		expect(vi.mocked(disablePlugin).mock.lastCall![1]).toMatchObject({
			force: true,
		});
	});

	it("redirects an enable and a disable to the page that reports the change", async () => {
		vi.mocked(enablePlugin).mockResolvedValueOnce({
			epoch: 1,
			cascade: ["fixture:plain"],
		});
		await expect(
			submitForm(enable, { id: "fixture:settings" }, { locals: admin }),
		).rejects.toMatchObject({
			status: 303,
			location:
				"/admin/plugins?enabled=fixture%3Asettings&also=fixture%3Aplain",
		});
		vi.mocked(disablePlugin).mockResolvedValueOnce({ epoch: 2, cascade: [] });
		await expect(
			submitForm(disable, { id: "fixture:settings" }, { locals: admin }),
		).rejects.toMatchObject({
			status: 303,
			location: "/admin/plugins?disabled=fixture%3Asettings",
		});
	});

	it("saves a valid patch of a plugin's global settings, and refuses what the schema refuses", async () => {
		const ok = await callRemote<{ issues: unknown[] }>(
			saveGlobalSettings,
			{ id: "fixture:settings", patch: { greeting: "Hello" } },
			{ locals: admin },
		);
		expect(ok).toEqual({ issues: [] });
		const store = settingsStore().forPlugin("fixture:settings" as never, {
			global: v.object({ greeting: v.pipe(v.string(), v.minLength(1)) }),
		});
		expect(await store.global.get()).toEqual({ greeting: "Hello" });

		const refused = await callRemote<{
			issues: { path: string }[];
		}>(
			saveGlobalSettings,
			{ id: "fixture:settings", patch: { greeting: "" } },
			{ locals: admin },
		);
		expect(refused.issues.map((issue) => issue.path)).toEqual(["greeting"]);
		expect(await store.global.get()).toEqual({ greeting: "Hello" });
	});

	it("lists a plugin's stored settings for the admin page, and refuses a setting a plugin without settings does not have", async () => {
		const shown = await allAdminSettings(bundled);
		expect(Object.keys(shown)).toEqual(["fixture:settings"]);
		expect(shown["fixture:settings"]!.values).toEqual({ greeting: "Hello" });
		expect(shown["fixture:settings"]!.fields.map((field) => field.key)).toEqual(
			["greeting"],
		);

		const plain = await callRemote<{ issues: { path: string }[] }>(
			saveGlobalSettings,
			{ id: "fixture:plain", patch: { anything: "x" } },
			{ locals: admin },
		);
		expect(plain.issues.map((issue) => issue.path)).toEqual(["anything"]);
	});

	it("lets a failure that is not a refused value propagate, unchanged", async () => {
		const store = settingsStore();
		const spy = vi.spyOn(store, "forPlugin").mockImplementationOnce(() => {
			throw new Error("the settings store is down");
		});
		try {
			await expect(
				callRemote(
					saveGlobalSettings,
					{ id: "fixture:settings", patch: { greeting: "x" } },
					{ locals: admin },
				),
			).rejects.toThrow("the settings store is down");
		} finally {
			spy.mockRestore();
		}
	});

	it("names a plugin that is not bundled as not found, and refuses a member", async () => {
		expect(
			await codeOf(
				callRemote(
					saveGlobalSettings,
					{ id: "fixture:unknown", patch: {} },
					{ locals: admin },
				),
			),
		).toBe("plugin-not-found");
		expect(
			await codeOf(
				callRemote(
					saveGlobalSettings,
					{ id: "fixture:settings", patch: {} },
					{ locals: member },
				),
			),
		).toBe("forbidden");
	});

	it("purges a disabled plugin's data and answers that it did", async () => {
		// A plugin that was enabled once and is disabled now: its row keeps its data (the bundled lookup
		// of this build does not know the fixture, so the row is what makes the purge possible).
		await db()
			.insert(pluginState)
			.values({
				pluginId: "fixture:settings",
				enabled: false,
				installedVersion: "1.0.0",
				enableSeq: 1,
			})
			.onConflictDoNothing();
		await provisionPlugin(config, "fixture:settings" as never, undefined);
		const result = await submitForm<{ purged: true }>(
			purge,
			{ id: "fixture:settings" },
			{ locals: admin },
		);
		expect(result.result).toEqual({ purged: true });
	});
});

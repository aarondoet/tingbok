vi.mock("../server/jobs/index.ts", () => ({
	jobs: () => ({ enqueue: async () => "job" }),
}));
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginId, PluginManifest } from "@tingbok/plugin-sdk";
import { HookAbort } from "@tingbok/plugin-sdk";
import { asc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../tests/helpers/postgres.ts";
import { type Config, dbConnectionOptions } from "../server/config.ts";
import { connect, type Database } from "../server/db/client.ts";
import { migrateDatabase } from "../server/db/migrate.ts";
import {
	pluginActivation,
	pluginSetting,
	pluginState,
} from "../server/db/schema/index.ts";
import {
	type CommandDeps,
	disablePlugin,
	enableBuiltInsOnFirstBoot,
	enablePlugin,
	PluginCommandError,
	purgePluginData,
} from "./admin.ts";
import { provisionPlugin, purgePlugin, withFirstBootLock } from "./db.ts";
import {
	PluginRegistry,
	type InstalledPlugin,
} from "@tingbok/plugin-sdk/runtime";
import type { PluginRow } from "@tingbok/plugin-sdk/runtime";

const database = await useTestDatabase();
const config: Config = configFor(database);
await migrateDatabase(config.db);

/** A folder of migrations, `name` → SQL, as the plugin build lists it. */
function migrations(files: Record<string, string>): string {
	const folder = mkdtempSync(join(tmpdir(), "tingbok-admin-migrations-"));
	for (const [name, text] of Object.entries(files)) {
		mkdirSync(join(folder, name));
		writeFileSync(join(folder, name, "migration.sql"), text);
	}
	return folder;
}

const broken = migrations({
	"20261206120000_broken":
		"CREATE TABLE broken (id integer PRIMARY KEY);\nTHIS IS NOT SQL;",
});

function manifest(
	id: string,
	extra: Partial<PluginManifest> = {},
): InstalledPlugin {
	return {
		manifest: {
			id: id as PluginId,
			version: "1.0.0",
			apiVersion: "^1.0.0",
			title: (() => "t") as unknown as PluginManifest["title"],
			description: (() => "d") as unknown as PluginManifest["description"],
			...extra,
		} as PluginManifest,
	};
}

const alpha = manifest("fixture:alpha");
const beta = manifest("fixture:beta", {
	dependencies: { required: { "fixture:alpha": "^1.0.0" } },
});
const gamma = manifest("fixture:gamma");
const failing = manifest("fixture:failing");
const installed = [alpha, beta, gamma, failing];
const folders: Record<string, string | undefined> = {
	"fixture:alpha": undefined,
	"fixture:beta": undefined,
	"fixture:gamma": undefined,
	"fixture:failing": broken,
};

/** The commands' dependencies over the test database, with recorded effects. */
function harness() {
	const { db, close } = connect(dbConnectionOptions(config.db), 1);
	const published: number[] = [];
	const hooks: string[] = [];
	const asked: string[] = [];
	const refreshed = vi.fn(async () => undefined);
	const closed: PluginId[] = [];
	const provisioned: PluginId[] = [];
	const registry = new PluginRegistry(installed, {
		base: [],
		rebuildPermissions: () => undefined,
	});
	const deps: CommandDeps = {
		database: db,
		registry,
		bundled: (id) =>
			installed.some((p) => p.manifest.id === id)
				? { version: "1.0.0", folder: folders[id] }
				: undefined,
		provision: async (id, folder) => {
			provisioned.push(id);
			return provisionPlugin(config, id, folder);
		},
		ask: async (name, pluginId) => {
			asked.push(`${name} ${pluginId}`);
		},
		hook: async (name, pluginId) => {
			hooks.push(`${name} ${pluginId}`);
		},
		publish: async (_tx, epoch) => {
			published.push(epoch);
		},
		refresh: refreshed,
		closePool: async (id) => {
			closed.push(id);
		},
		purge: (id, actor) => purgePlugin(config, id, actor),
		rows: async (): Promise<PluginRow[]> =>
			(await db.query.pluginState.findMany()).map((row) => ({
				pluginId: row.pluginId as PluginId,
				enabled: row.enabled,
				installedVersion: row.installedVersion,
				enableSeq: row.enableSeq,
			})),
	};
	return {
		deps,
		db,
		close,
		published,
		hooks,
		asked,
		refreshed,
		closed,
		provisioned,
	};
}

const admin = {
	kind: "user" as const,
	id: "00000000-0000-4000-8000-000000000001",
};

async function epoch(db: Database): Promise<number> {
	const row = await db.query.pluginActivation.findFirst({
		where: { id: true },
		columns: { epoch: true },
	});
	return row!.epoch;
}

async function auditActions(db: Database): Promise<string[]> {
	const rows = await db.query.auditLog.findMany({
		columns: { action: true },
		orderBy: (table) => [asc(table.seq)],
	});
	return rows.map((row) => row.action);
}

describe("plugin enablement commands", () => {
	beforeEach(async () => {
		// A clean slate for every test: the enablement, the settings and the epoch. The audit log keeps
		// its entries (the database refuses to delete them), so the tests check for entries they cause.
		const { db, close } = connect(dbConnectionOptions(config.db), 1);
		try {
			await db.delete(pluginSetting);
			await db.delete(pluginState);
			await db
				.update(pluginActivation)
				.set({ epoch: 0 })
				.where(eq(pluginActivation.id, true));
		} finally {
			await close();
		}
	});

	it("enables a plugin: one epoch, the state row, the hook, the audit entry and the bus message", async () => {
		const h = harness();
		try {
			const result = await enablePlugin(h.deps, {
				id: "fixture:alpha",
				actor: admin,
				request: { ip: "192.0.2.7", userAgent: "Vitest" },
			});
			expect(result).toEqual({ epoch: 1, cascade: [] });
			expect(h.published).toEqual([1]);
			expect(h.hooks).toEqual(["plugin.enable fixture:alpha"]);
			expect(h.refreshed).toHaveBeenCalled();
			expect(h.provisioned).toEqual(["fixture:alpha"]);
			const [row] = await h.db.query.pluginState.findMany({
				where: { pluginId: "fixture:alpha" },
			});
			expect(row).toMatchObject({ enabled: true, installedVersion: "1.0.0" });
			expect(row!.enableSeq).toBeGreaterThan(0);
			expect(await auditActions(h.db)).toContain("core:plugin.enabled");
		} finally {
			await h.close();
		}
	});

	it("enabling a running plugin changes nothing", async () => {
		const h = harness();
		try {
			await enablePlugin(h.deps, { id: "fixture:alpha", actor: admin });
			const before = await epoch(h.db);
			const result = await enablePlugin(h.deps, {
				id: "fixture:alpha",
				actor: admin,
			});
			expect(result).toEqual({ epoch: before, cascade: [] });
			expect(h.published).toEqual([before]);
		} finally {
			await h.close();
		}
	});

	it("asks the other plugins first, and changes nothing when one refuses, unless the admin insists", async () => {
		const h = harness();
		try {
			const refusing = {
				...h.deps,
				ask: async () => {
					throw new HookAbort((() => "Not on a Sunday") as never);
				},
			};
			const refusal = { code: "hook-aborted", refusal: "Not on a Sunday" };
			await expect(
				enablePlugin(refusing, { id: "fixture:alpha", actor: admin }),
			).rejects.toMatchObject(refusal);
			expect(h.provisioned).toEqual([]);
			await enablePlugin(h.deps, { id: "fixture:alpha", actor: admin });
			await expect(
				disablePlugin(refusing, { id: "fixture:alpha", actor: admin }),
			).rejects.toMatchObject(refusal);
			expect(h.published).toEqual([1]);
			await disablePlugin(refusing, {
				id: "fixture:alpha",
				actor: admin,
				force: true,
			});
			expect(h.published).toEqual([1, 2]);
			await enablePlugin(h.deps, { id: "fixture:alpha", actor: admin });
			await disablePlugin(h.deps, { id: "fixture:alpha", actor: admin });
			expect(h.asked).toEqual([
				"plugin.enable fixture:alpha",
				"plugin.enable fixture:alpha",
				"plugin.disable fixture:alpha",
			]);
			// A failure that is no refusal is not turned into one.
			await expect(
				enablePlugin(
					{ ...h.deps, ask: () => Promise.reject(new Error("boom")) },
					{ id: "fixture:alpha", actor: admin },
				),
			).rejects.toThrow("boom");
		} finally {
			await h.close();
		}
	});

	it("refuses a plugin the registry does not state, with no reasons", async () => {
		const h = harness();
		try {
			const deps = {
				...h.deps,
				registry: {
					resolve: () => ({
						order: [],
						states: new Map(),
						permissions: {} as never,
					}),
				},
			};
			await expect(
				enablePlugin(deps, { id: "fixture:alpha", actor: admin }),
			).rejects.toMatchObject({ code: "plugin-blocked", reasons: [] });
		} finally {
			await h.close();
		}
	});

	it("refuses a plugin whose required dependency is not enabled, and names the reason", async () => {
		const h = harness();
		try {
			const error = await enablePlugin(h.deps, {
				id: "fixture:beta",
				actor: admin,
			}).catch((caught: unknown) => caught);
			expect(error).toBeInstanceOf(PluginCommandError);
			expect((error as PluginCommandError).code).toBe("plugin-blocked");
			expect((error as PluginCommandError).reasons).toEqual([
				{
					code: "dependency-unavailable",
					dependency: "fixture:alpha",
					because: "disabled",
				},
			]);
			expect(h.published).toEqual([]);
		} finally {
			await h.close();
		}
	});

	it("refuses a disable while a running plugin requires it, and names the dependants", async () => {
		const h = harness();
		try {
			await enablePlugin(h.deps, { id: "fixture:alpha", actor: admin });
			await enablePlugin(h.deps, { id: "fixture:beta", actor: admin });
			const published = [...h.published];
			const error = await disablePlugin(h.deps, {
				id: "fixture:alpha",
				actor: admin,
			}).catch((caught: unknown) => caught);
			expect(error).toBeInstanceOf(PluginCommandError);
			expect((error as PluginCommandError).code).toBe("plugin-has-dependants");
			expect((error as PluginCommandError).dependants).toEqual([
				"fixture:beta",
			]);
			expect(h.closed).toEqual([]);
			expect(h.published).toEqual(published);

			await disablePlugin(h.deps, { id: "fixture:beta", actor: admin });
			const disabled = await disablePlugin(h.deps, {
				id: "fixture:alpha",
				actor: admin,
			});
			expect(disabled.cascade).toEqual([]);
			const reenabled = await enablePlugin(h.deps, {
				id: "fixture:alpha",
				actor: admin,
			});
			expect(reenabled.cascade).toEqual([]);
			expect(h.closed).toEqual(["fixture:beta", "fixture:alpha"]);
		} finally {
			await h.close();
		}
	});

	it("disables a plugin, keeps its row and its data, and does nothing when it is not enabled", async () => {
		const h = harness();
		try {
			await enablePlugin(h.deps, { id: "fixture:gamma", actor: admin });
			const result = await disablePlugin(h.deps, {
				id: "fixture:gamma",
				actor: admin,
			});
			expect(result.cascade).toEqual([]);
			const [row] = await h.db.query.pluginState.findMany({
				where: { pluginId: "fixture:gamma" },
			});
			expect(row!.enabled).toBe(false);
			const again = await disablePlugin(h.deps, {
				id: "fixture:gamma",
				actor: admin,
			});
			expect(again.cascade).toEqual([]);
			const never = await disablePlugin(h.deps, {
				id: "fixture:failing",
				actor: admin,
			});
			expect(never.cascade).toEqual([]);
			expect(await auditActions(h.db)).toContain("core:plugin.disabled");
		} finally {
			await h.close();
		}
	});

	it("keeps the plugin disabled when its migrations fail", async () => {
		const h = harness();
		try {
			const error = await enablePlugin(h.deps, {
				id: "fixture:failing",
				actor: admin,
			}).catch((caught: unknown) => caught);
			expect((error as PluginCommandError).code).toBe(
				"plugin-migration-failed",
			);
			const rows = await h.db.query.pluginState.findMany({
				where: { pluginId: "fixture:failing" },
			});
			expect(rows).toEqual([]);
			expect(h.published).toEqual([]);
		} finally {
			await h.close();
		}
	});

	it("refuses ids that are not bundled or not well formed", async () => {
		const h = harness();
		try {
			for (const id of ["fixture:unknown", "not an id"]) {
				await expect(
					enablePlugin(h.deps, { id, actor: admin }),
				).rejects.toMatchObject({ code: "plugin-not-found" });
				await expect(
					disablePlugin(h.deps, { id, actor: admin }),
				).rejects.toMatchObject({ code: "plugin-not-found" });
			}
		} finally {
			await h.close();
		}
	});

	it("purges a disabled plugin's data and its settings, and refuses an enabled one", async () => {
		const h = harness();
		try {
			await enablePlugin(h.deps, { id: "fixture:gamma", actor: admin });
			await expect(
				purgePluginData(h.deps, { id: "fixture:gamma", actor: admin }),
			).rejects.toMatchObject({ code: "plugin-still-enabled" });
			await disablePlugin(h.deps, { id: "fixture:gamma", actor: admin });
			await h.db.insert(pluginSetting).values({
				pluginId: "fixture:gamma",
				scope: "global",
				scopeId: "",
				value: { color: "red" },
			});
			await purgePluginData(h.deps, { id: "fixture:gamma", actor: admin });
			const settings = await h.db.query.pluginSetting.findMany({
				where: { pluginId: "fixture:gamma" },
			});
			expect(settings).toEqual([]);
			expect(await auditActions(h.db)).toContain("core:plugin.purged");
		} finally {
			await h.close();
		}
	});

	it("purges a plugin that is no longer bundled, and refuses one that was never known", async () => {
		const h = harness();
		try {
			await h.db.insert(pluginState).values({
				pluginId: "fixture:removed",
				enabled: false,
				installedVersion: "0.1.0",
				enableSeq: 1,
			});
			// The removed plugin's schema still exists from when it was enabled.
			await provisionPlugin(config, "fixture:removed" as PluginId, undefined);
			await expect(
				purgePluginData(h.deps, { id: "fixture:removed", actor: admin }),
			).resolves.toBeUndefined();
			await expect(
				purgePluginData(h.deps, { id: "fixture:nowhere", actor: admin }),
			).rejects.toMatchObject({ code: "plugin-not-found" });
		} finally {
			await h.close();
		}
	});
});

describe("first boot", () => {
	const system = { kind: "system" as const };
	const noLock = <T>(run: () => Promise<T>) => run();

	beforeEach(async () => {
		const { db, close } = connect(dbConnectionOptions(config.db), 1);
		try {
			await db.delete(pluginSetting);
			await db.delete(pluginState);
			await db
				.update(pluginActivation)
				.set({ epoch: 0 })
				.where(eq(pluginActivation.id, true));
		} finally {
			await close();
		}
	});

	it("enables the built-ins in the given order, so the first one has the lowest enable sequence", async () => {
		const h = harness();
		try {
			const result = await enableBuiltInsOnFirstBoot(h.deps, {
				ids: ["fixture:alpha", "fixture:gamma"],
				actor: system,
				lock: noLock,
			});
			expect(result).toEqual({
				ran: true,
				enabled: ["fixture:alpha", "fixture:gamma"],
				skipped: [],
			});
			expect(await epoch(h.db)).toBe(2);
			const rows = await h.db.query.pluginState.findMany({
				orderBy: (table) => [asc(table.enableSeq)],
			});
			expect(rows.map((row) => row.pluginId)).toEqual([
				"fixture:alpha",
				"fixture:gamma",
			]);
			expect(h.hooks).toEqual([
				"plugin.enable fixture:alpha",
				"plugin.enable fixture:gamma",
			]);
		} finally {
			await h.close();
		}
	});

	it("reports a built-in that cannot run with its reasons and enables the others", async () => {
		const h = harness();
		try {
			const result = await enableBuiltInsOnFirstBoot(h.deps, {
				// beta needs alpha, which is installed but not enabled yet.
				ids: ["fixture:beta", "fixture:gamma", "fixture:failing"],
				actor: system,
				lock: noLock,
			});
			expect(result.enabled).toEqual(["fixture:gamma"]);
			expect(result.skipped.map(({ id, code }) => [id, code])).toEqual([
				["fixture:beta", "plugin-blocked"],
				["fixture:failing", "plugin-migration-failed"],
			]);
			expect(result.skipped[0]!.reasons).toEqual([
				{
					code: "dependency-unavailable",
					dependency: "fixture:alpha",
					because: "disabled",
				},
			]);
		} finally {
			await h.close();
		}
	});

	it("does nothing when the enablement was stored before, even if every plugin is disabled", async () => {
		const h = harness();
		try {
			await h.db.insert(pluginState).values({
				pluginId: "fixture:gamma",
				enabled: false,
				installedVersion: "1.0.0",
				enableSeq: 1,
			});
			const result = await enableBuiltInsOnFirstBoot(h.deps, {
				ids: ["fixture:alpha"],
				actor: system,
				lock: noLock,
			});
			expect(result).toEqual({ ran: false, enabled: [], skipped: [] });
			expect(h.provisioned).toEqual([]);
		} finally {
			await h.close();
		}
	});

	it("does nothing when the activation epoch has moved, even without any stored row", async () => {
		const h = harness();
		try {
			await h.db
				.update(pluginActivation)
				.set({ epoch: 3 })
				.where(eq(pluginActivation.id, true));
			const result = await enableBuiltInsOnFirstBoot(h.deps, {
				ids: ["fixture:alpha"],
				actor: system,
				lock: noLock,
			});
			expect(result.ran).toBe(false);
			expect(await epoch(h.db)).toBe(3);
		} finally {
			await h.close();
		}
	});

	it("propagates an error that is not a refused command", async () => {
		const h = harness();
		try {
			h.deps.hook = async () => {
				throw new Error("the hook engine is down");
			};
			await expect(
				enableBuiltInsOnFirstBoot(h.deps, {
					ids: ["fixture:alpha"],
					actor: system,
					lock: noLock,
				}),
			).rejects.toThrow("the hook engine is down");
		} finally {
			await h.close();
		}
	});

	it("runs one first boot at a time: a second run waits for the first to finish", async () => {
		const order: string[] = [];
		const run = (name: string) =>
			withFirstBootLock(config, async () => {
				order.push(`${name} in`);
				await new Promise((resolve) => setTimeout(resolve, 50));
				order.push(`${name} out`);
				return name;
			});
		await expect(Promise.all([run("first"), run("second")])).resolves.toEqual([
			"first",
			"second",
		]);
		// Whichever run reaches the database first takes the lock; the other waits, so the two never overlap.
		const [firstName, , secondName] = order.map((step) => step.split(" ")[0]);
		expect(order.slice(0, 2)).toEqual([`${firstName} in`, `${firstName} out`]);
		expect(order.slice(2)).toEqual([`${secondName} in`, `${secondName} out`]);
		expect(new Set([firstName, secondName])).toEqual(
			new Set(["first", "second"]),
		);
	});
});

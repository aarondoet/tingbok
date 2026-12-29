/*
 * The instance's plugin activation against PostgreSQL and the bus: it starts from the stored enablement,
 * follows the database when a `plugin` bus message arrives, and gives the commands their dependencies.
 */
import type {
	PluginId,
	PluginManifest,
	ServerContext,
} from "@tingbok/plugin-sdk";
import { eq } from "drizzle-orm";
import * as v from "valibot";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getRequestEvent } from "../../../tests/helpers/app-server.ts";
import { configFor } from "../../../tests/helpers/db.ts";
import type { Config } from "../server/config.ts";
import { useTestDatabase } from "../../../tests/helpers/postgres.ts";
import { bus, startBus, stopBus } from "../server/bus/index.ts";
import { logger } from "../server/log.ts";
import { db, startDatabase, stopDatabase } from "../server/db/index.ts";
import { migrateDatabase } from "../server/db/migrate.ts";
import {
	pluginActivation,
	pluginState,
	user,
} from "../server/db/schema/index.ts";
import { startJobs, stopJobs } from "../server/jobs/index.ts";
import {
	startPermissions,
	stopPermissions,
} from "../server/permissions/index.ts";
import type { Actor } from "../server/permissions/types.ts";
import { acting } from "./acting.ts";
import { startStorage } from "../server/storage/index.ts";
import { setAuth } from "../server/auth/index.ts";
import { FRONT_MATTER_TOPIC } from "../server/front-matter/schemas.ts";
import { CORE_SOURCE } from "@tingbok/plugin-sdk/runtime";
import { closePluginPools, pluginSchemas } from "./db.ts";
import {
	activePluginIds,
	connectTimezoneHook,
	registrations,
	setActivePlugins,
} from "./instance.ts";
import { getTimezone, setTimezoneResolver } from "../../lib/time/timezone.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { meetingType, protocol } from "../server/db/schema/index.ts";
import {
	commandDeps,
	currentActivation,
	pluginRunning,
	ensurePluginActivation,
	handleActivation,
	liveActingContext,
	liveConfirmedUntil,
	livePermissionsAllows,
	livePluginFileDeps,
	livePluginAttachments,
	livePluginLifecycle,
	livePluginPdfDeps,
	livePluginExports,
	pluginCatalogue,
	pluginRegistry,
	pluginServers,
	refreshPluginActivation,
	reloadServerEntry,
	startFirstBoot,
	startPluginActivation,
	startPluginServers,
} from "./live.ts";
import type { SetupEntry } from "@tingbok/plugin-sdk/runtime";
import { msg, setContextProvider } from "#lib/i18n/runtime.ts";

const { current } = vi.hoisted(() => ({
	current: { config: undefined as unknown },
}));
vi.mock("#lib/server/startup.ts", () => ({ config: () => current.config }));
vi.mock("$app/server", () => import("../../../tests/helpers/app-server.ts"));

const database = await useTestDatabase();
const config = configFor(database);
current.config = config;
const silent = {
	info: () => {},
	warn: () => {},
	error: () => {},
	fatal: () => {},
};
await migrateDatabase(config.db);
await startDatabase(config, { log: silent as never });
await startBus(config, { log: silent as never });
startPermissions(config);
await startStorage(config, { log: silent as never });
await startJobs(config, { log: silent as never });

const actor = { kind: "system" as const };

async function setEpoch(epoch: number): Promise<void> {
	await db()
		.update(pluginActivation)
		.set({ epoch })
		.where(eq(pluginActivation.id, true));
}

beforeAll(async () => {
	await setEpoch(0);
});

afterAll(async () => {
	await stopJobs();
	stopPermissions();
	await closePluginPools();
	await stopBus();
	await stopDatabase();
});

describe("the instance's plugin activation", () => {
	it("refuses to be used before it starts", () => {
		expect(() => currentActivation()).toThrow(/before startPluginActivation/);
		expect(() => pluginRegistry()).toThrow(/before startPluginActivation/);
	});

	it("starts from the stored enablement: the epoch, the core source and the registry", async () => {
		const activation = await startPluginActivation();
		expect(activation.epoch).toBe(0);
		expect(activation.order).toEqual([]);
		expect(activation.sources).toEqual([CORE_SOURCE]);
		expect(currentActivation()).toBe(activation);
		expect(pluginRegistry().resolve(new Set()).order).toEqual([]);
		expect(pluginRunning("builtin:mail")).toBe(false);
	});

	it("serves requests with the activation as it is, without a database read while it is fresh", async () => {
		const response = new Response("served");
		const result = await handleActivation({
			event: {} as never,
			resolve: async () => response,
		});
		expect(result).toBe(response);
		expect((await ensurePluginActivation()).epoch).toBe(0);
	});

	it("follows the database when it is asked to refresh", async () => {
		await setEpoch(5);
		expect((await refreshPluginActivation()).epoch).toBe(5);
		expect(currentActivation().epoch).toBe(5);
	});

	it("follows the database when a plugin message arrives on the bus", async () => {
		await setEpoch(9);
		await bus().publishNow("plugin", "9");
		const deadline = performance.now() + 10_000;
		while (currentActivation().epoch !== 9) {
			if (performance.now() > deadline)
				throw new Error("No refresh after the message");
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
		expect(currentActivation().epoch).toBe(9);
	});
});

describe("the commands' dependencies on this instance", () => {
	it("knows which plugins are bundled: none in this build for an unknown id", () => {
		expect(
			commandDeps(config).bundled("fixture:none" as PluginId),
		).toBeUndefined();
	});

	it("reads the stored enablement rows", async () => {
		expect(await commandDeps(config).rows()).toEqual([]);
		await db().insert(pluginState).values({
			pluginId: "fixture:stored",
			enabled: true,
			installedVersion: "1.0.0",
			enableSeq: 3,
		});
		expect(await commandDeps(config).rows()).toEqual([
			{
				pluginId: "fixture:stored",
				enabled: true,
				installedVersion: "1.0.0",
				enableSeq: 3,
			},
		]);
		await db().delete(pluginState);
	});

	it("provisions a plugin's schema, publishes the epoch in the transaction and refreshes", async () => {
		const deps = commandDeps(config);
		const id = "fixture:live" as PluginId;
		await deps.provision(id, undefined);
		const publish = vi.spyOn(bus(), "publish");
		await db().transaction(async (tx) => {
			await deps.publish(tx, 12);
			// The claims of the enabled plugins are part of the compiled front-matter schemas.
			expect(publish).toHaveBeenCalledWith(tx, "plugin", "12");
			expect(publish).toHaveBeenCalledWith(tx, "cache", FRONT_MATTER_TOPIC);
		});
		publish.mockRestore();
		await expect(deps.refresh()).resolves.toMatchObject({ epoch: 9 });
		await deps.closePool(id);
	});

	it("records a plugin's after-hook event in the transaction (the outbox)", async () => {
		const deps = commandDeps(config);
		await db().transaction(async (tx) => {
			await deps.hook("plugin.enable", "fixture:live" as PluginId, tx);
		});
		const events = await db().query.eventOutbox.findMany({
			columns: { name: true },
		});
		expect(events.map((event) => event.name)).toContain("core:plugin.enable");
	});

	it("purges a plugin's data through the purge of this instance", async () => {
		const deps = commandDeps(config);
		expect(await pluginSchemas()).toContain("plugin_fixture_live");
		await deps.purge("fixture:live" as PluginId, actor);
		expect(await pluginSchemas()).not.toContain("plugin_fixture_live");
	});
});

describe("the admin's catalogue on this instance", () => {
	it("lists the given plugins with the stored enablement and the epoch, and names a disabled plugin in the request's language", async () => {
		const entries = [
			{
				id: "fixture:one",
				sourceId: 1,
				manifest: {
					id: "fixture:one",
					version: "1.0.0",
					apiVersion: "^1.0.0",
					title: msg("plugin_fixture_one_title", [
						[1, "en", "One"],
						[1, "de", "Eins"],
					]),
					description: msg("plugin_fixture_one_description", [
						[1, "en", "The first fixture"],
						[1, "de", "Das erste Testbeispiel"],
					]),
				} as unknown as PluginManifest,
			},
		];
		// The request is in German and the plugin is disabled, so only core's sources are active.
		setContextProvider(() => ({ locale: "de", sources: [0], epoch: 9 }));
		const { epoch, plugins } = await pluginCatalogue(entries).finally(() =>
			setContextProvider(() => undefined),
		);
		expect(epoch).toBe(9);
		expect(plugins).toEqual([
			expect.objectContaining({
				id: "fixture:one",
				title: "Eins",
				description: "Das erste Testbeispiel",
				version: "1.0.0",
				enabled: false,
				status: "disabled",
				hasMigrations: false,
				hasData: false,
			}),
		]);
	});
});

describe("the plugin servers of this instance", () => {
	const ok = "fixture:servers-ok" as PluginId;
	const broken = "fixture:servers-broken" as PluginId;
	const extending = "fixture:servers-extending" as PluginId;
	/** A plugin of this build: only those have a version to register with. */
	const target = "builtin:people" as PluginId;
	const captured: { ctx?: ServerContext } = {};
	const manifestOf = (id: PluginId) =>
		({ id, version: "1.0.0" }) as unknown as PluginManifest;
	const entries: SetupEntry[] = [
		{
			id: ok,
			version: "1.0.0",
			manifest: {
				...manifestOf(ok),
				datasetAccess: "purge",
				protocolAccess: ["create", "edit"],
				ruleTriggers: [
					{
						id: `${ok}/noticed`,
						label: msg("plugin_fixture_noticed", []) as never,
						config: v.object({}),
					},
				],
			},
			entry: {
				actions: { ping: {} as never },
				setup: (ctx) => {
					captured.ctx = ctx;
					ctx.actions.define("ping", {
						input: {} as never,
						permission: "core:plugin.manage",
						handler: () => ({ pong: true }),
					} as never);
					return { answer: 42 };
				},
			},
		},
		{
			id: broken,
			version: "1.0.0",
			manifest: manifestOf(broken),
			entry: {
				actions: {},
				setup: () => {
					throw new Error("cannot start");
				},
			},
		},
		{
			id: extending,
			version: "1.0.0",
			manifest: manifestOf(extending),
			entry: {
				actions: {},
				setup: (ctx) => {
					ctx.plugins.extend(target, () => {
						throw new Error("bad provider");
					});
				},
			},
		},
		{
			id: target,
			version: "1.0.0",
			manifest: manifestOf(target),
			entry: { actions: {}, setup: () => ({}) as never },
		},
	];

	async function addUser(email: string, locale: string): Promise<string> {
		const [created] = await db()
			.insert(user)
			.values({ name: "Ida", email, locale })
			.returning({ id: user.id });
		return created!.id;
	}

	it("refuses to be used before the servers start", () => {
		expect(() => pluginServers()).toThrow(/before startPluginServers/);
	});

	it("runs each setup, defines its actions and records a failed setup", async () => {
		const logged = vi.spyOn(logger, "error");
		const plugins = await startPluginServers(entries);
		expect(pluginServers()).toBe(plugins);
		// Registering with another plugin can fail long after the setup: that is only logged.
		expect(logged).toHaveBeenCalledWith(
			{ plugin: extending, target, err: new Error("bad provider") },
			"A plugin could not register with another plugin",
		);
		logged.mockRestore();
		expect(plugins.isFailed(extending)).toBe(false);
		expect(plugins.isFailed(target)).toBe(false);
		expect(plugins.isFailed(broken)).toBe(true);
		expect(plugins.failures().get(broken)).toBe("cannot start");
		expect(plugins.isFailed(ok)).toBe(false);
		expect(registrations.missingActions(ok, ["ping"])).toEqual([]);
	});

	it("gives a setup the context of this instance: its identity, database, time zone and users' languages", async () => {
		const ctx = captured.ctx!;
		expect(ctx.id).toBe(ok);
		expect(ctx.version).toBe("1.0.0");
		expect(ctx.db).toBeDefined();
		await expect(ctx.time.getTimezone()).resolves.toBe(await getTimezone());
		const userId = await addUser("servers-locale@example.org", "de");
		await expect(ctx.auth.localeOf(userId)).resolves.toBe("de");
		await expect(
			ctx.auth.localeOf("00000000-0000-7000-8000-000000000002"),
		).rejects.toThrow(/has a saved language/);
		await db().delete(user);
		expect(ctx.languages()).toEqual(expect.arrayContaining(["en", "de"]));
	});

	it("asks the time zone hook with the ids a plugin gives", async () => {
		const ctx = captured.ctx!;
		const seen: unknown[] = [];
		connectTimezoneHook({
			core: {
				run: async (_point: string, payload: unknown) => {
					seen.push(payload);
					return "Asia/Tokyo";
				},
			},
		} as never);
		try {
			await expect(
				ctx.time.getTimezone({ protocolId: "p", typeId: "t", userId: "u" }),
			).resolves.toBe("Asia/Tokyo");
			await ctx.time.getTimezone({ typeId: "t" });
			await ctx.time.getTimezone();
		} finally {
			setTimezoneResolver(undefined);
		}
		expect(seen).toEqual([
			{ protocolId: "p", typeId: "t", userId: "u" },
			{ typeId: "t" },
			{},
		]);
	});

	it("gives a plugin the cache of this instance: a committed invalidation from its own connection drops the value", async () => {
		const ctx = captured.ctx!;
		await commandDeps(config).provision(ok, undefined);
		let loads = 0;
		const read = () =>
			ctx.cache.cached("n", async () => ++loads, {
				invalidatedBy: "numbers",
				ttl: { hours: 1 },
			});
		expect(await read()).toBe(1);
		await expect(
			ctx.db.transaction(async (tx) => {
				await ctx.cache.invalidate(tx, "numbers");
				throw new Error("rolled back");
			}),
		).rejects.toThrow("rolled back");
		await ctx.cache.invalidate(ctx.db, "others");
		expect(await read()).toBe(1);
		await ctx.db.transaction((tx) => ctx.cache.invalidate(tx, "numbers"));
		await vi.waitFor(async () => expect(await read()).toBe(2), 10_000);
	});

	it("tells a plugin the name of this site and whether search engines may list a page", async () => {
		const { seo } = captured.ctx!;
		await expect(seo.site()).resolves.toEqual({ name: "Tingbok" });
		const page = { kind: "plugin-page", pluginId: ok, path: "/p/x" } as const;
		await expect(seo.indexing(page)).resolves.toEqual({
			index: true,
			source: "instance",
		});
		current.config = { ...config, seoNoindex: true };
		try {
			await expect(seo.indexing(page)).resolves.toEqual({
				index: false,
				source: "instance",
			});
		} finally {
			current.config = config;
		}
	});

	it("hands a plugin the planned protocols of this instance: one is created and deleted on the database", async () => {
		const ctx = captured.ctx!;
		const [type] = await db()
			.insert(meetingType)
			.values({
				name: "Live planned",
				shortName: "lp",
				agendaStart: [],
				agendaEnd: [],
			})
			.returning({ id: meetingType.id });
		const created = await ctx.protocols!.create({
			typeId: type!.id,
			originKey: "live-planned-1",
			date: Temporal.PlainDate.from("2027-01-05"),
		});
		expect(created.created).toBe(true);
		// The plugin that numbers motions is asked, with the language and zone of this instance.
		const asked: unknown[] = [];
		const running = activePluginIds();
		setActivePlugins(["builtin:motions" as PluginId]);
		const owner = vi
			.spyOn(registrations, "identityAssignOf")
			.mockReturnValue((request) => {
				asked.push(request);
				return Promise.resolve("M-7");
			});
		await expect(
			ctx.protocols!.issueIds({
				protocolId: created.protocolId,
				namespace: "M",
				count: 1,
			}),
		).resolves.toEqual(["M-7"]);
		expect(asked).toEqual([
			expect.objectContaining({ namespace: "M", lang: "motion" }),
		]);
		owner.mockRestore();
		setActivePlugins(running);
		await expect(
			ctx.protocols!.deletePlanned(created.protocolId),
		).resolves.toEqual({
			deleted: true,
		});
	});

	it("answers until when the user of the request has confirmed that it is them, for that user alone", async () => {
		const at = Temporal.Instant.from("2026-12-28T12:00:00Z");
		const asked = vi.fn(async () => at);
		setAuth({ confirmation: { confirmedUntil: asked } } as never);
		const user = {
			kind: "user",
			id: "user-1",
			groups: new Set<string>(),
		} as const;
		// Outside a request, as in a job.
		expect(await liveConfirmedUntil(user)).toBeUndefined();
		const during = async (locals: object, actor: Actor = user) => {
			getRequestEvent.mockReturnValueOnce({ locals } as never);
			return liveConfirmedUntil(actor);
		};
		const locals = { user: { id: "user-1" }, session: { id: "s1" } };
		expect(await during({})).toBeUndefined();
		expect(await during({ user: locals.user })).toBeUndefined();
		expect(await during(locals, { kind: "system" })).toBeUndefined();
		expect(await during(locals, { ...user, id: "user-2" })).toBeUndefined();
		expect(asked).not.toHaveBeenCalled();
		expect(await during(locals)).toBe(at);
		expect(asked).toHaveBeenCalledExactlyOnceWith({
			userId: "user-1",
			sessionId: "s1",
		});
		// The context of a plugin asks the same.
		expect(await captured.ctx!.auth.confirmedUntil()).toBeUndefined();
		getRequestEvent.mockReturnValueOnce({ locals } as never);
		expect(
			await acting.run(user, () => captured.ctx!.auth.confirmedUntil()),
		).toBe(at);
		setAuth(undefined);
	});

	it("hands a plugin the lifecycle of this instance, for what its manifest declares", async () => {
		const missing = { protocolId: "00000000-0000-4000-8000-000000000000" };
		await expect(captured.ctx!.protocols!.publish(missing)).rejects.toThrow(
			'protocolAccess: ["lifecycle"]',
		);
		const calls = livePluginLifecycle({
			id: ok,
			manifest: { ...manifestOf(ok), protocolAccess: ["lifecycle"] },
		});
		// Outside a request, as in a job, the refusal is in English.
		await expect(calls.publish(missing)).rejects.toMatchObject({
			body: { code: "protocol-not-found" },
		});
		const [type] = await db()
			.insert(meetingType)
			.values({
				name: "Live lifecycle",
				shortName: "lli",
				agendaStart: [],
				agendaEnd: [],
			})
			.returning({ id: meetingType.id });
		const [row] = await db()
			.insert(protocol)
			.values({
				slug: "lli-2027-01-05",
				typeId: type!.id,
				status: "in-progress",
			})
			.returning({ id: protocol.id });
		await calls.changeStatus({ protocolId: row!.id, to: "draft" });
		await expect(
			db().query.protocol.findFirst({ where: { id: row!.id } }),
		).resolves.toMatchObject({ status: "draft" });
	});

	it("hands a plugin the attachments of this instance, for what its manifest declares", async () => {
		const missing = "00000000-0000-4000-8000-000000000000";
		await expect(captured.ctx!.attachments.list(missing)).resolves.toEqual([]);
		await expect(
			captured.ctx!.attachments.remove(missing, missing),
		).rejects.toThrow('protocolAccess: ["attachments"]');
		const files = livePluginAttachments({
			id: ok,
			manifest: { ...manifestOf(ok), protocolAccess: ["attachments"] },
		});
		await expect(files.remove(missing, missing)).rejects.toMatchObject({
			body: { code: "protocol-not-found" },
		});
	});

	it("starts no rule of this instance for a protocol that does not exist", async () => {
		await expect(
			captured.ctx!.rules.fire({
				trigger: `${ok}/noticed`,
				protocolId: "00000000-0000-4000-8000-000000000000",
				key: "once",
			}),
		).resolves.toBeUndefined();
	});

	it("purges a dataset of this instance for a plugin that declares it, and audits which plugin did", async () => {
		const ctx = captured.ctx!;
		const [type] = await db()
			.insert(meetingType)
			.values({
				name: "Live purge",
				shortName: "lpu",
				agendaStart: [],
				agendaEnd: [],
			})
			.returning({ id: meetingType.id });
		const { protocolId } = await ctx.protocols!.create({
			typeId: type!.id,
			originKey: "live-purge-1",
			date: Temporal.PlainDate.from("2027-01-05"),
		});
		const purge = (dryRun: boolean) =>
			ctx.datasets.purge("core/protocols", {
				ids: [protocolId],
				dryRun,
			});
		const audited = () =>
			db().query.auditLog.findMany({
				where: { action: "core:dataset.purged" },
			});
		const stored = () =>
			db().query.protocol.findFirst({ where: { id: protocolId } });

		await expect(purge(true)).resolves.toEqual([protocolId]);
		expect(await stored()).toBeDefined();
		expect(await audited()).toEqual([]);

		await expect(purge(false)).resolves.toEqual([protocolId]);
		expect(await stored()).toBeUndefined();
		expect(await audited()).toMatchObject([
			{
				actorKind: "system",
				targetKind: "dataset",
				targetId: "core/protocols",
				metadata: { plugin: ok, count: 1 },
			},
		]);
	});

	it("lets a plugin reach another plugin's exports only while that plugin runs", () => {
		const ctx = captured.ctx!;
		expect(ctx.plugins.get(ok)).toBeUndefined();
		expect(ctx.plugins.version(ok)).toBeUndefined();
	});

	it("does not request a failed plugin from the activation", async () => {
		const spy = vi.spyOn(pluginRegistry(), "apply");
		await db()
			.insert(pluginState)
			.values([
				{
					pluginId: broken,
					enabled: true,
					installedVersion: "1.0.0",
					enableSeq: 1,
				},
				{
					pluginId: ok,
					enabled: true,
					installedVersion: "1.0.0",
					enableSeq: 2,
				},
			]);
		try {
			await refreshPluginActivation();
			const requested = spy.mock.lastCall![0];
			expect(requested.has(broken)).toBe(false);
			expect(requested.has(ok)).toBe(true);
		} finally {
			spy.mockRestore();
			await db().delete(pluginState);
		}
	});

	it("runs a plugin's setup again on reload: a fixed setup revives it, a failing one keeps it out", async () => {
		const plugins = pluginServers();
		const revived: SetupEntry = {
			id: broken,
			version: "1.0.0",
			manifest: manifestOf(broken),
			entry: { actions: {}, setup: () => ({ revived: true }) },
		};
		await expect(reloadServerEntry(revived)).resolves.toBeUndefined();
		expect(plugins.isFailed(broken)).toBe(false);

		const failing: SetupEntry = {
			id: ok,
			version: "1.0.0",
			manifest: manifestOf(ok),
			entry: {
				actions: { ping: {} as never },
				setup: () => {
					throw new Error("boom");
				},
			},
		};
		await expect(reloadServerEntry(failing)).resolves.toBe("boom");
		expect(plugins.isFailed(ok)).toBe(true);

		await expect(reloadServerEntry(entries[0]!)).resolves.toBeUndefined();
		expect(plugins.isFailed(ok)).toBe(false);
		expect(registrations.missingActions(ok, ["ping"])).toEqual([]);
	});
});

describe("the outgoing allow-lists of the plugins", () => {
	const printerId = "builtin:printer" as PluginId;
	const other = "fixture:outbound" as PluginId;
	// Nothing listens on the discard port; the policy decides whether a request gets that far.
	const target = "http://127.0.0.1:9/";

	/** Starts a printer and another plugin under `config`, and returns each one's `ctx.http` error for the target. */
	async function refusalsUnder(
		config: Config,
	): Promise<{ printer?: string; other?: string }> {
		const http: Record<string, ServerContext["http"]> = {};
		const setupOf = (id: PluginId) => (ctx: ServerContext) => {
			http[id] = ctx.http;
			return {};
		};
		const entryOf = (id: PluginId): SetupEntry => ({
			id,
			version: "1.0.0",
			manifest: { id, version: "1.0.0" } as unknown as PluginManifest,
			entry: { actions: {}, setup: setupOf(id) } as never,
		});
		const original = current.config;
		current.config = config;
		try {
			await startPluginServers([entryOf(printerId), entryOf(other)]);
		} finally {
			current.config = original;
		}
		const errorOf = (id: PluginId) =>
			http[id]!.fetch(target, { timeoutMs: 2_000 }).then(
				() => undefined,
				(error: Error) => error.name,
			);
		return { printer: await errorOf(printerId), other: await errorOf(other) };
	}

	it("refuses private addresses by default, and admits the printers only the addresses PRINTER_ALLOW_PRIVATE names", async () => {
		const refused = await refusalsUnder(config);
		expect(refused.printer).toBe("OutboundTargetError");
		expect(refused.other).toBe("OutboundTargetError");

		const admitted = await refusalsUnder(
			configFor(database, { PRINTER_ALLOW_PRIVATE: "http://127.0.0.1:9" }),
		);
		expect(admitted.printer).not.toBe("OutboundTargetError");
		// The printers' list does not widen the calendar's.
		expect(admitted.other).toBe("OutboundTargetError");
	});
});

describe("the undeclared reads of this instance", () => {
	const reader = "fixture:undeclared-reader" as PluginId;
	const read = "fixture:undeclared-read" as PluginId;

	it("warns, in the log, when a plugin reads a plugin it does not declare", async () => {
		const warn = vi.spyOn(logger, "warn");
		try {
			await startPluginServers([
				{
					id: reader,
					version: "1.0.0",
					manifest: {
						id: reader,
						version: "1.0.0",
					} as unknown as PluginManifest,
					entry: {
						actions: {},
						setup: (ctx) => {
							ctx.plugins.get(read);
						},
					},
				},
			]);
			expect(warn).toHaveBeenCalledWith(
				{ consumer: reader, plugin: read },
				"A plugin reads another plugin it does not declare as a dependency",
			);
		} finally {
			warn.mockRestore();
		}
	});
});

describe("the services a plugin's files and PDF export use", () => {
	const MISSING = "00000000-0000-4000-8000-000000000000";

	it("reads the instance's services for the plugin's files", () => {
		const files = livePluginFileDeps();
		expect(files.database).toBeDefined();
		expect(files.storage).toBeDefined();
		expect(files.clock().epochMilliseconds).toBeGreaterThan(0);
	});

	it("reads the instance's services for the PDF export", async () => {
		const pdf = livePluginPdfDeps();
		expect(pdf.clock().epochMilliseconds).toBeGreaterThan(0);
		await expect(pdf.timeZone(MISSING)).resolves.toEqual(expect.any(String));
		expect(pdf.attachments(MISSING)).toBeDefined();
		await expect(pdf.userLocale(MISSING)).resolves.toBeUndefined();
		await expect(pdf.template(MISSING)).resolves.toBeDefined();
		const display = pdf.display({
			locale: "en",
			timeZone: "Europe/Berlin",
			inApp: false,
		});
		expect(display).toBeDefined();
	});

	it("answers a plugin's permission check with the policy for whoever it acts for", async () => {
		const visitor = { kind: "anonymous" } as const;
		const can = vi.fn(() => true);
		const allows = livePermissionsAllows({
			loadPolicy: async () =>
				({ can, isAdmin: () => false, hasGroup: () => false }) as never,
			actor: () => visitor,
			protocolRef: async () => undefined,
			meetingTypeRef: async (id) => ({ kind: "type", id }),
		});
		const permission = "core:protocol.read" as never;
		await expect(allows({ permission })).resolves.toBe(true);
		expect(can).toHaveBeenCalledWith(visitor, permission);
		await expect(
			allows({ permission, resource: { typeId: "t-1" } }),
		).resolves.toBe(true);
		expect(can).toHaveBeenLastCalledWith(visitor, permission, {
			kind: "type",
			id: "t-1",
		});
		await expect(allows({ permission, groups: ["board"] })).resolves.toBe(
			false,
		);
	});

	it("lets a plugin act for a user with their current groups, and as a visitor once their access has ended", async () => {
		const held = new Set(["board"]);
		setAuth({
			groups: {
				current: async (id: string) =>
					id === "ada"
						? { kind: "groups", groups: held }
						: { kind: "ended", reason: "expired" },
			},
		} as never);
		try {
			const ctx = liveActingContext();
			const seen = async () => ctx.current();
			await expect(ctx.asUser("ada", seen)).resolves.toEqual({
				kind: "user",
				id: "ada",
				groups: held,
			});
			await expect(ctx.asUser("gone", seen)).resolves.toEqual({
				kind: "anonymous",
			});
		} finally {
			setAuth(undefined);
		}
	});

	it("exports no PDF and no page, and reads no stored export, of a protocol that does not exist", async () => {
		const pdfs = livePluginExports("fixture:sample" as PluginId);
		await expect(
			pdfs.exportPdf({ protocolId: MISSING }),
		).resolves.toBeUndefined();
		await expect(
			pdfs.exportHtml({ protocolId: MISSING }),
		).resolves.toBeUndefined();
		await expect(
			pdfs.readStoredExport({
				protocolId: MISSING,
				kind: "fixture:sample/sheet",
			}),
		).resolves.toBeUndefined();
	});
});

describe("the first boot on this instance", () => {
	it("runs on a database that never stored the enablement, and not again once it has", async () => {
		await db().delete(pluginState);
		await setEpoch(0);
		// The run enables the built-in plugins of this build, under the lock.
		expect(await startFirstBoot(config)).toEqual({
			ran: true,
			enabled: [
				"builtin:people",
				"builtin:attendance",
				"builtin:printer",
				"builtin:mail",
				"builtin:calendar",
				"builtin:meetings",
				"builtin:todos",
				"builtin:motions",
				"builtin:search",
				"builtin:retention",
			],
			skipped: [],
		});
		await db().insert(pluginState).values({
			pluginId: "fixture:stored",
			enabled: false,
			installedVersion: "1.0.0",
			enableSeq: 1,
		});
		expect(await startFirstBoot(config)).toEqual({
			ran: false,
			enabled: [],
			skipped: [],
		});
		await db().delete(pluginState);
	});

	it("reports a built-in it was given and could not enable", async () => {
		await db().delete(pluginState);
		await setEpoch(0);
		expect(await startFirstBoot(config, ["builtin:missing"])).toMatchObject({
			ran: true,
			enabled: [],
			skipped: [{ id: "builtin:missing", code: "plugin-not-found" }],
		});
	});
});

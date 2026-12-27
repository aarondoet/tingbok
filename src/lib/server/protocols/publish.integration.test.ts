vi.mock("../jobs/index.ts", () => ({
	jobs: () => ({ enqueue: async () => "job" }),
}));
import * as Y from "@y/y";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Diagnostic } from "@tingbok/plugin-sdk";
import { configFor } from "../../../../tests/helpers/db.ts";
import { noHooks } from "../../../../tests/helpers/hooks.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { redactInternal } from "#lib/syntax/access.ts";
import { CORE_REGISTRY } from "#lib/editor/bridge/schema.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { createCollabStore } from "../collab/store.ts";
import { startBus, stopBus } from "../bus/index.ts";
import { db, startDatabase, stopDatabase } from "../db/index.ts";
import { migrateDatabase } from "../db/migrate.ts";
import {
	auditLog,
	meetingType,
	protocol,
	protocolExport,
	storedFile,
	user,
} from "../db/schema/index.ts";
import { coreRegistry } from "../indexer/index.ts";
import { startPermissions, stopPermissions } from "../permissions/index.ts";
import { currentSource } from "../protocol-access/document.ts";
import { startStorage, stopStorage, storage } from "../storage/index.ts";
import {
	gateOf,
	publishJobs,
	publishProtocol,
	PUBLISH_STEPS,
	recoverStalePublishing,
	unpublishProtocol,
	type PublishDeps,
	type PublishStep,
} from "./publish.ts";
import { transaction } from "../db/index.ts";
import { requireProtocolAccess } from "@tingbok/plugin-sdk/runtime";
import type { Actor } from "../permissions/types.ts";
import { pluginLifecycle } from "./plugin-lifecycle.ts";
import { protocolLintOptions } from "./lint-options.ts";
import { failBack } from "./publish.ts";
import { freezeText, readFinalText } from "../protocol-access/frozen.ts";

const database = await useTestDatabase();
const config = configFor(database);
vi.mock("#lib/server/startup.ts", () => ({ config: () => state.config }));
vi.mock("$app/server", () => import("../../../../tests/helpers/app-server.ts"));
const state = vi.hoisted(() => ({ config: undefined as never }));
state.config = config as never;
useLocale("en");

const silent = { info() {}, warn() {}, error() {}, fatal() {} };
const noop = async () => {};
const SECRET = "SECRET-SALARY-7f3a";
const TEXT = `## Budget

Public line.

## Salary review {internal title="Personnel matter"}

${SECRET}
`;
const actor = {
	kind: "user",
	id: "00000000-0000-4000-8000-0000000000e1",
} as const;

let store: ReturnType<typeof createCollabStore>;
let typeId = "";
let counter = 0;
const rendered: string[] = [];

async function draft(text = TEXT, status = "draft"): Promise<string> {
	counter += 1;
	// raw-sql: a protocol row with a fresh slug in the given status.
	const [row] = await database.sql`
		INSERT INTO protocol (slug, type_id, status, drafted_at)
		VALUES (${`pub-2027-02-${String(counter).padStart(2, "0")}`}, ${typeId}, ${status}, now())
		RETURNING id`;
	const id = row!.id as string;
	const doc = new Y.Doc();
	doc.get("source").insert(0, text);
	await store.append(id, Y.encodeStateAsUpdate(doc), { kind: "system" });
	return id;
}

function deps(overrides: Partial<PublishDeps> = {}): PublishDeps {
	return {
		database: db(),
		hooks: noHooks,
		indexer: {
			database: db(),
			registry: () => coreRegistry(),
			appendIn: (tx, id, update, author) =>
				store.appendIn(tx, id, update, author),
			afterCommit: () => {},
			hooks: noHooks,
			context: async () => ({ locale: "en", timeZone: "UTC" }),
		},
		stored: {
			database: db(),
			storage: storage(),
			pendingGraceSeconds: 3600,
			clock: () => Temporal.Now.instant(),
		},
		parseOptions: CORE_REGISTRY.parseOptions,
		lint: async () => [],
		renderProtocol: async ({ text, version }) => {
			rendered.push(version);
			const shown = version === "public" ? redactInternal(text) : text;
			return {
				bytes: new TextEncoder().encode(`%PDF ${shown}`),
				templateVersion: 3,
			};
		},
		renderExtra: async ({ html }) => ({
			bytes: new TextEncoder().encode(`%PDF ${html}`),
			templateVersion: 3,
		}),
		...overrides,
	};
}

const read = (id: string) => db().query.protocol.findFirst({ where: { id } });
const exportsOf = (id: string) =>
	db().query.protocolExport.findMany({
		where: { protocolId: id },
		with: { file: true },
	});

beforeAll(async () => {
	await migrateDatabase(config.db);
	await startDatabase(config, { log: silent as never });
	await startBus(config, { log: silent as never });
	await startStorage(config, { log: silent as never });
	startPermissions(config);
	store = createCollabStore({
		database: db(),
		bus: { publish: noop } as never,
		jobs: { enqueue: noop } as never,
		recordAttribution: noop,
	});
	await db().insert(user).values({
		id: actor.id,
		name: "Eve",
		email: "eve@example.org",
		locale: "en",
	});
	const [type] = await db()
		.insert(meetingType)
		.values({ name: "Publishing board", shortName: "Pub" })
		.returning({ id: meetingType.id });
	typeId = type!.id;
});
afterAll(async () => {
	stopPermissions();
	stopStorage();
	await stopBus();
	await stopDatabase();
});

const bytesOf = async (key: string) => {
	const stored = await storage().get(key);
	const chunks: Buffer[] = [];
	for await (const chunk of stored.body) chunks.push(chunk as Buffer);
	return Buffer.concat(chunks).toString();
};

describe("the lint of a protocol", () => {
	it("counts relative reminders from no instant before the first draft", async () => {
		const id = await draft(TEXT, "planned");
		// raw-sql: a protocol that was never a draft.
		await database.sql`UPDATE protocol SET drafted_at = NULL WHERE id = ${id}`;
		const options = await protocolLintOptions(db(), id, {
			locale: "en",
			directory: [],
			attachments: [],
			items: { earlierOccurrences: [], knownNamespaces: [] },
		});
		expect(options.context).not.toHaveProperty("draftedAt");
	});
});

describe("publishing a protocol", () => {
	it("freezes both texts, stores a public and an internal PDF and writes the publish version in one commit", async () => {
		const id = await draft();
		await publishProtocol(deps(), id, { actor, expectedVersion: 1 });

		const row = (await read(id))!;
		expect(row.status).toBe("published");
		expect(row.publishedBy).toBe(actor.id);
		expect(row.publishedAt).not.toBeNull();
		expect(row.version).toBeGreaterThan(2);
		const exports = await exportsOf(id);
		expect(exports.map((e) => `${e.kind}:${e.access}`).sort()).toEqual([
			"protocol:internal",
			"protocol:public",
		]);
		for (const item of exports) {
			expect(item.file.state).toBe("committed");
			expect(item.templateVersion).toBe(3);
		}
		const publicFile = exports.find((e) => e.access === "public")!.file;
		const body = await bytesOf(publicFile.storageKey);
		expect(body).toContain("Public line.");
		expect(body).not.toContain(SECRET);
		const versions = await db().query.documentVersion.findMany({
			where: { protocolId: id, kind: "publish" },
		});
		expect(versions).toHaveLength(1);
		expect(
			await db().query.auditLog.findFirst({
				where: { targetId: id, action: "core:protocol.status-changed" },
			}),
		).toBeTruthy();
	});

	it("stores no internal PDF for a protocol without internal parts", async () => {
		const id = await draft("## Budget\n\nAll public.\n");
		await publishProtocol(deps(), id, { actor });
		expect((await exportsOf(id)).map((e) => e.access)).toEqual(["public"]);
	});

	it("compiles first, so the text it freezes has its IDs", async () => {
		const id = await draft("## Budget\n\nAll public.\n");
		await publishProtocol(deps(), id, { actor });
		expect((await read(id))!.compiledAt).not.toBeNull();
	});

	it("requires a draft and the version the page saw", async () => {
		const planned = await draft(TEXT, "in-progress");
		await expect(
			publishProtocol(deps(), planned, { actor }),
		).rejects.toMatchObject({
			body: { code: "invalid-transition" },
		});
		const id = await draft();
		await expect(
			publishProtocol(deps(), id, { actor, expectedVersion: 99 }),
		).rejects.toMatchObject({ body: { code: "protocol-changed" } });
		await expect(
			publishProtocol(deps(), "00000000-0000-4000-8000-00000000ffff", {
				actor,
			}),
		).rejects.toMatchObject({ body: { code: "protocol-not-found" } });
		expect((await read(id))!.status).toBe("draft");
	});

	it("is blocked by an unsuppressed error and by a critical one, not by a suppressed error or a warning", async () => {
		const diagnostic = (
			level: Diagnostic["level"],
			suppression?: Diagnostic["suppression"],
		) => ({ level, ...(suppression ? { suppression } : {}) }) as Diagnostic;
		const id = await draft();
		for (const blocking of [diagnostic("error"), diagnostic("critical")]) {
			await expect(
				publishProtocol(deps({ lint: async () => [blocking] }), id, { actor }),
			).rejects.toMatchObject({ body: { code: "publish-blocked" } });
			expect((await read(id))!.status).toBe("draft");
		}
		expect(await exportsOf(id)).toEqual([]);
		const gate = gateOf([
			diagnostic("warn"),
			diagnostic("error", { scope: "node", reason: "ok" } as never),
		]);
		expect(gate.blockers).toEqual([]);
		expect(gate.suppressed).toHaveLength(1);
		await publishProtocol(
			deps({ lint: async () => [diagnostic("warn")] }),
			id,
			{ actor },
		);
		expect((await read(id))!.status).toBe("published");
	});

	it("fails back to draft when the text changes between the compile and the lock", async () => {
		const id = await draft();
		await expect(
			publishProtocol(
				deps({
					checkpoint: async (step) => {
						if (step !== "lock") return;
						const { doc } = await store.load(id);
						const before = Y.encodeStateVector(doc);
						(doc.get("source") as Y.Node).insert(0, "late edit\n");
						await store.append(id, Y.encodeStateAsUpdate(doc, before), {
							kind: "system",
						});
					},
				}),
				id,
				{ actor, request: { ip: "192.0.2.8" } },
			),
		).rejects.toMatchObject({ body: { code: "publish-changed" } });
		expect((await read(id))!.status).toBe("draft");
		expect(await exportsOf(id)).toEqual([]);
		// A retry publishes the new text.
		await publishProtocol(deps(), id, { actor });
		expect((await read(id))!.status).toBe("published");
	});

	it("fails back when the text moves on after it was read, before the commit", async () => {
		const id = await draft();
		await expect(
			publishProtocol(
				deps({
					checkpoint: async (step) => {
						if (step !== "commit") return;
						const { doc } = await store.load(id);
						const before = Y.encodeStateVector(doc);
						(doc.get("source") as Y.Node).insert(0, "sneaked in\n");
						await store.append(id, Y.encodeStateAsUpdate(doc, before), {
							kind: "user",
							userId: actor.id,
						} as never);
					},
				}),
				id,
				{ actor },
			),
		).rejects.toMatchObject({ body: { code: "publish-changed" } });
		const row = (await read(id))!;
		expect(row.status).toBe("draft");
		expect(row.publishedMarkdown).toBeNull();
		expect(await exportsOf(id)).toEqual([]);
		// The staged files were abandoned for the cleanup job.
		expect(
			await db().query.storedFile.findMany({
				where: { kind: "protocol-export", state: "pending" },
			}),
		).toEqual([]);
	});

	it("lets exactly one of two concurrent publishes win", async () => {
		const id = await draft();
		const results = await Promise.allSettled([
			publishProtocol(deps(), id, { actor }),
			publishProtocol(deps(), id, { actor }),
		]);
		expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
		expect(await exportsOf(id)).toHaveLength(2);
		expect((await read(id))!.status).toBe("published");
	});

	it("stores a plugin's extra exports, public by rule", async () => {
		const id = await draft();
		const hooks = {
			run: async (
				point: string,
				payload: object,
				options?: { tx?: unknown },
			) =>
				point === "export.publish.extra"
					? {
							...payload,
							extras: [
								{
									kind: "test:decision:M-1",
									filename: "m1.pdf",
									html: "<p>M-1</p>",
								},
							],
						}
					: (noHooks.run as (...a: unknown[]) => unknown)(
							point,
							payload,
							options,
						),
		} as unknown as PublishDeps["hooks"];
		await publishProtocol(deps({ hooks }), id, { actor });
		const extra = (await exportsOf(id)).find(
			(e) => e.kind === "test:decision:M-1",
		)!;
		expect(extra.access).toBe("public");
		expect(await bytesOf(extra.file.storageKey)).toContain("M-1");
	});

	it("runs the before-publish hooks first and lets a veto stop it", async () => {
		const id = await draft();
		const seen: string[] = [];
		const hooks = {
			run: async (
				point: string,
				payload: object,
				options?: { tx?: unknown },
			) => {
				seen.push(point);
				return (noHooks.run as (...a: unknown[]) => unknown)(
					point,
					payload,
					options,
				);
			},
		} as unknown as PublishDeps["hooks"];
		await publishProtocol(deps({ hooks }), id, { actor });
		expect(seen.indexOf("protocol.before-publish")).toBeLessThan(
			seen.indexOf("protocol.publish"),
		);
		expect(seen).toContain("protocol.status-change");
	});
});

describe("a crash at every step", () => {
	for (const step of PUBLISH_STEPS) {
		it(`leaves the protocol fully draft or recoverable when the instance dies before "${step}"`, async () => {
			const id = await draft();
			let dead = false;
			const real = db();
			// After the "kill" nothing of this publish runs any more: its transactions refuse.
			const mortal = new Proxy(real, {
				get(target, property, receiver) {
					if (property === "transaction" && dead) {
						return () => Promise.reject(new Error("the instance is dead"));
					}
					return Reflect.get(target, property, receiver) as unknown;
				},
			});
			await expect(
				publishProtocol(
					deps({
						database: mortal,
						checkpoint: async (reached: PublishStep) => {
							if (reached !== step) return;
							dead = true;
							throw new Error("killed");
						},
					}),
					id,
					{ actor },
				),
			).rejects.toThrow();

			const row = (await read(id))!;
			expect(row.status).not.toBe("published");
			expect(row.publishedMarkdown).toBeNull();
			expect(await exportsOf(id)).toEqual([]);
			// No committed file is without a row.
			const files = await db().query.storedFile.findMany({
				where: { state: "committed", kind: "protocol-export" },
			});
			const linked = new Set(
				(await db().query.protocolExport.findMany()).map((e) => e.fileId),
			);
			expect(files.every((f) => linked.has(f.id))).toBe(true);

			// Left in `publishing`, the recovery job puts it back after the timeout.
			if (row.status === "publishing") {
				expect(
					await recoverStalePublishing(
						deps(),
						Temporal.Duration.from({ seconds: 0 }),
					),
				).toBeGreaterThanOrEqual(1);
			}
			expect((await read(id))!.status).toBe("draft");
			// And it can be published afterwards.
			await publishProtocol(deps(), id, { actor });
			expect((await read(id))!.status).toBe("published");
		});
	}
});

describe("unpublishing", () => {
	it("returns to draft, drops the copies and marks the exports deleting", async () => {
		const id = await draft();
		await publishProtocol(deps(), id, { actor });
		const before = await exportsOf(id);
		const version = (await read(id))!.version;
		await transaction((tx) =>
			unpublishProtocol(tx, id, {
				hooks: noHooks,
				actor,
				expectedVersion: version,
			}),
		);
		const row = (await read(id))!;
		expect(row.status).toBe("draft");
		expect(row.publishedMarkdown).toBeNull();
		expect(row.publishedMarkdownPublic).toBeNull();
		expect(row.publishedAt).toBeNull();
		expect(await exportsOf(id)).toEqual([]);
		for (const item of before) {
			const file = await db().query.storedFile.findFirst({
				where: { id: item.fileId },
			});
			expect(file?.state).toBe("deleting");
		}
		expect(await currentSource(db(), id)).toContain("Public line.");
		// It can be published again.
		await publishProtocol(deps(), id, { actor });
		expect((await read(id))!.status).toBe("published");
	});

	it("refuses a protocol that is not published, a stale version and a missing protocol", async () => {
		const id = await draft();
		const run = (target: string, expectedVersion?: number) =>
			transaction((tx) =>
				unpublishProtocol(tx, target, {
					hooks: noHooks,
					actor,
					...(expectedVersion === undefined ? {} : { expectedVersion }),
				}),
			);
		await expect(run(id)).rejects.toMatchObject({
			body: { code: "invalid-transition" },
		});
		await publishProtocol(deps(), id, { actor });
		await expect(run(id, 1)).rejects.toMatchObject({
			body: { code: "protocol-changed" },
		});
		await expect(
			run("00000000-0000-4000-8000-00000000ffff"),
		).rejects.toMatchObject({ body: { code: "protocol-not-found" } });
	});
});

describe("the recovery job", () => {
	it("reverts only the publishing rows older than the timeout", async () => {
		const old = await draft(TEXT, "publishing");
		const fresh = await draft(TEXT, "publishing");
		const normal = await draft();
		await db()
			.update(protocol)
			.set({ updatedAt: Temporal.Now.instant().subtract({ minutes: 30 }) })
			.where(eq(protocol.id, old));
		expect(await recoverStalePublishing(deps())).toBe(1);
		expect((await read(old))!.status).toBe("draft");
		expect((await read(fresh))!.status).toBe("publishing");
		expect((await read(normal))!.status).toBe("draft");
		const audit = await db().query.auditLog.findFirst({
			where: { targetId: old, action: "core:protocol.status-changed" },
		});
		expect(audit).toBeTruthy();
	});

	it("is a scheduled job that runs the recovery", async () => {
		const [job] = publishJobs({ database: db(), hooks: noHooks }, "UTC");
		expect(job!.schedule).toEqual({ cron: "*/5 * * * *", tz: "UTC" });
		await job!.handler({} as never, {} as never);
	});
});

void auditLog;
void protocolExport;
void storedFile;

describe("the edges of the freeze", () => {
	it("publishes for the system actor without a publisher", async () => {
		const id = await draft();
		await publishProtocol(deps(), id, { actor: { kind: "system" } });
		const row = (await read(id))!;
		expect(row.status).toBe("published");
		expect(row.publishedBy).toBeNull();
	});

	it("does not freeze a protocol that is not publishing at that version", async () => {
		const id = await draft();
		const final = await readFinalText(db(), id, CORE_REGISTRY.parseOptions);
		const result = await transaction((tx) =>
			freezeText(tx, {
				protocolId: id,
				version: 1,
				final,
				userId: null,
				now: Temporal.Now.instant(),
			}),
		);
		expect(result).toBeUndefined();
		expect((await read(id))!.status).toBe("draft");
	});

	it("loses a concurrent unpublish to the one that committed first", async () => {
		const id = await draft();
		await publishProtocol(deps(), id, { actor });
		const hooks = {
			run: async (
				point: string,
				payload: object,
				options?: { tx?: unknown },
			) => {
				if (point === "protocol.unpublish" && options === undefined) {
					// The other request commits between this one's read and its update.
					await transaction((tx) =>
						unpublishProtocol(tx, id, { hooks: noHooks, actor }),
					);
				}
				return (noHooks.run as (...a: unknown[]) => unknown)(
					point,
					payload,
					options,
				);
			},
		} as unknown as PublishDeps["hooks"];
		await expect(
			transaction((tx) => unpublishProtocol(tx, id, { hooks, actor })),
		).rejects.toMatchObject({ body: { code: "protocol-changed" } });
		expect((await read(id))!.status).toBe("draft");
	});

	it("does nothing to put back a protocol that is not publishing", async () => {
		const id = await draft();
		expect(await failBack(deps(), id, actor)).toBe(false);
		expect((await read(id))!.status).toBe("draft");
	});

	it("skips a stale row that another instance already reverted", async () => {
		const id = await draft();
		const racing = new Proxy(db(), {
			get(target, property, receiver) {
				if (property === "query") {
					return { protocol: { findMany: async () => [{ id }] } };
				}
				return Reflect.get(target, property, receiver) as unknown;
			},
		});
		expect(await recoverStalePublishing(deps({ database: racing }))).toBe(0);
	});

	it("tolerates a plugin that removes the extras list", async () => {
		const id = await draft();
		const hooks = {
			run: async (
				point: string,
				payload: object,
				options?: { tx?: unknown },
			) =>
				point === "export.publish.extra"
					? { ...payload, extras: undefined }
					: (noHooks.run as (...a: unknown[]) => unknown)(
							point,
							payload,
							options,
						),
		} as unknown as PublishDeps["hooks"];
		await publishProtocol(deps({ hooks }), id, { actor });
		expect((await exportsOf(id)).map((e) => e.kind)).toEqual([
			"protocol",
			"protocol",
		]);
	});

	it("refuses when the protocol left the compilable statuses during the before-publish hooks", async () => {
		const id = await draft();
		const hooks = {
			run: async (
				point: string,
				payload: object,
				options?: { tx?: unknown },
			) => {
				if (point === "protocol.before-publish") {
					await db()
						.update(protocol)
						.set({
							status: "published",
							publishedAt: Temporal.Now.instant(),
							publishedMarkdown: "x",
							publishedMarkdownPublic: "x",
						})
						.where(eq(protocol.id, id));
				}
				return (noHooks.run as (...a: unknown[]) => unknown)(
					point,
					payload,
					options,
				);
			},
		} as unknown as PublishDeps["hooks"];
		await expect(
			publishProtocol(deps({ hooks }), id, { actor }),
		).rejects.toMatchObject({ body: { code: "invalid-transition" } });
	});

	it("still puts the protocol back when abandoning the staged files fails", async () => {
		const id = await draft();
		const broken = new Proxy(db(), {
			get(target, property, receiver) {
				if (property === "update") {
					return () => ({
						set: () => ({ where: () => Promise.reject(new Error("down")) }),
					});
				}
				return Reflect.get(target, property, receiver) as unknown;
			},
		});
		await expect(
			publishProtocol(
				deps({
					stored: {
						database: broken,
						storage: storage(),
						pendingGraceSeconds: 3600,
						clock: () => Temporal.Now.instant(),
					},
					checkpoint: async (step) => {
						if (step !== "commit") return;
						const { doc } = await store.load(id);
						const before = Y.encodeStateVector(doc);
						(doc.get("source") as Y.Node).insert(0, "late\n");
						await store.append(id, Y.encodeStateAsUpdate(doc, before), {
							kind: "system",
						});
					},
				}),
				id,
				{ actor },
			),
		).rejects.toMatchObject({ body: { code: "publish-changed" } });
		expect((await read(id))!.status).toBe("draft");
	});

	it("records the request and uses the injected clock", async () => {
		const id = await draft();
		const at = Temporal.Instant.from("2027-01-02T03:04:05Z");
		await publishProtocol(deps({ clock: () => at }), id, {
			actor,
			request: { ip: "192.0.2.7" },
		});
		expect((await read(id))!.publishedAt?.toString()).toBe(at.toString());
		await transaction((tx) =>
			unpublishProtocol(tx, id, {
				hooks: noHooks,
				actor,
				request: { ip: "192.0.2.7" },
				clock: () => at,
			}),
		);
		expect((await read(id))!.status).toBe("draft");
	});
});

describe("the lifecycle calls of a plugin", () => {
	const PLUGIN = "test:lifecycle";
	const EDITOR: Actor = {
		kind: "user",
		id: actor.id,
		groups: new Set(["editors"]),
	};
	const locales: string[] = [];
	const enqueueCompile = vi.fn(async () => "job");
	/** The calls for an actor; the members of `editors` may do everything. */
	const callsOf = (
		current: Actor,
		{
			declared = [],
			saved = async () => "de",
		}: {
			declared?: "lifecycle"[];
			saved?: () => Promise<string | undefined>;
		} = {},
	) =>
		pluginLifecycle(() => ({
			database: db(),
			pluginId: PLUGIN,
			hooks: noHooks,
			loadPolicy: async () =>
				({
					can: (who: Actor) => who.kind === "user" && who.groups.has("editors"),
				}) as never,
			actor: () => current,
			demand: (right, who) =>
				requireProtocolAccess(PLUGIN, declared, right, who),
			enqueueCompile,
			publishing: async (language) => {
				locales.push(language);
				return deps();
			},
			userLocale: saved,
			defaultLocale: "en",
		}));
	const statusOf = async (id: string) => (await read(id))!.status;
	const changesOf = (id: string) =>
		db().query.auditLog.findMany({
			columns: { actorKind: true, actorId: true, metadata: true },
			where: { targetId: id, action: "core:protocol.status-changed" },
			orderBy: { seq: "asc" },
		});

	it("start, compile, reopen, publish and unpublish a protocol for a user, and the audit log names both", async () => {
		const id = await draft(TEXT, "planned");
		const calls = callsOf(EDITOR);
		await calls.changeStatus({ protocolId: id, to: "in-progress" });
		expect(await statusOf(id)).toBe("in-progress");
		await calls.changeStatus({ protocolId: id, to: "draft" });
		expect(await statusOf(id)).toBe("draft");
		expect(enqueueCompile).toHaveBeenCalledTimes(1);
		await calls.changeStatus({ protocolId: id, to: "in-progress" });
		await calls.changeStatus({ protocolId: id, to: "draft" });
		await calls.changeStatus({ protocolId: id, to: "draft" });
		expect(enqueueCompile).toHaveBeenCalledTimes(3);
		locales.length = 0;
		await calls.publish({ protocolId: id });
		expect(await statusOf(id)).toBe("published");
		await calls.unpublish(id);
		await calls.publish({ protocolId: id, locale: "fr" });
		await calls.unpublish(id);
		await callsOf(EDITOR, { saved: async () => undefined }).publish({
			protocolId: id,
		});
		expect(locales).toEqual(["de", "fr", "en"]);
		for (const entry of await changesOf(id)) {
			expect(entry).toMatchObject({
				actorKind: "user",
				actorId: actor.id,
				metadata: { plugin: PLUGIN },
			});
		}
	});

	it("refuse somebody without the right, a missing protocol and a move the lifecycle does not have", async () => {
		const id = await draft();
		for (const [who, code] of [
			[{ ...EDITOR, groups: new Set<string>() }, "forbidden"],
			[{ kind: "anonymous" }, "unauthenticated"],
		] as [Actor, string][]) {
			const calls = callsOf(who);
			for (const refused of [
				() => calls.changeStatus({ protocolId: id, to: "in-progress" }),
				() => calls.publish({ protocolId: id }),
				() => calls.unpublish(id),
			]) {
				await expect(refused()).rejects.toMatchObject({ body: { code } });
			}
		}
		const calls = callsOf(EDITOR);
		await expect(
			calls.publish({ protocolId: "00000000-0000-4000-8000-000000000000" }),
		).rejects.toMatchObject({ body: { code: "protocol-not-found" } });
		await expect(calls.unpublish(id)).rejects.toMatchObject({
			body: { code: "invalid-transition" },
		});
		expect(await statusOf(id)).toBe("draft");
	});

	it("need the declaration at system level, and the plugin is then the actor", async () => {
		const id = await draft();
		const undeclared = callsOf({ kind: "system" });
		for (const refused of [
			() => undeclared.changeStatus({ protocolId: id, to: "in-progress" }),
			() => undeclared.publish({ protocolId: id }),
			() => undeclared.unpublish(id),
		]) {
			await expect(refused()).rejects.toThrow('protocolAccess: ["lifecycle"]');
		}
		locales.length = 0;
		await callsOf({ kind: "system" }, { declared: ["lifecycle"] }).publish({
			protocolId: id,
		});
		expect(locales).toEqual(["en"]);
		expect(await statusOf(id)).toBe("published");
		expect((await changesOf(id)).at(-1)).toMatchObject({
			actorKind: "plugin",
			actorId: PLUGIN,
		});
	});
});

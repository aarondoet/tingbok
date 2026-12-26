vi.mock("./jobs/index.ts", () => ({
	jobs: () => ({ enqueue: async () => "job" }),
}));
/**
 * The core hook emitters (P6-8), each driven by a test plugin that patches, vetoes or resolves.
 * The engine is the real one on a real database and the real outbox logic: an `after` handler runs
 * when the events are dispatched, and a second delivery pass does not run it again.
 */
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "@y/y";
import { isHttpError } from "@sveltejs/kit";
import {
	afterAll,
	afterEach,
	beforeAll,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import { HookAbort, type PluginId } from "@tingbok/plugin-sdk";
import { Temporal } from "#lib/time/temporal.ts";
import { getTimezone, setTimezoneResolver } from "#lib/time/timezone.ts";
import { m } from "#lib/i18n/generated/messages.js";
import { configFor } from "../../../tests/helpers/db.ts";
import { hookHarness, noHooks } from "../../../tests/helpers/hooks.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../tests/helpers/postgres.ts";
import { connectTimezoneHook } from "../plugin-runtime/instance.ts";
import { deleteAttachment, uploadAttachment } from "./attachments/service.ts";
import { createCollabStore } from "./collab/store.ts";
import { dbConnectionOptions } from "./config.ts";
import { connect } from "./db/client.ts";
import { migrateDatabase } from "./db/migrate.ts";
import { meetingType, user as userTable } from "./db/schema/index.ts";
import { runBefore } from "./hook-points.ts";
import { indexProtocol, coreRegistry } from "./indexer/index.ts";
import {
	createMeetingType,
	replaceAccessLists,
	type Settings,
	updateMeetingType,
} from "./meeting-types/admin.ts";
import { startPermissions, stopPermissions } from "./permissions/index.ts";
import { currentSource } from "./protocol-access/document.ts";
import { createProtocol } from "./protocols/create.ts";
import { deleteProtocol } from "./protocols/delete.ts";
import { DEFAULT_UPLOAD_POLICY } from "./storage/stage.ts";
import { createLocalStorage } from "./storage/local.ts";

useLocale("en");

const PLUGIN = "test:hooker" as PluginId;
const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 8);
const harness = hookHarness(db, [PLUGIN]);
const plugin = harness.engine.hooksFor(PLUGIN);
const system = { kind: "system" } as const;
const DATE = Temporal.PlainDate.from("2026-12-24");

beforeAll(() => {
	startPermissions(config, { database: db, bus: undefined });
});
afterAll(async () => {
	stopPermissions();
	await close();
});
afterEach(() => {
	setTimezoneResolver(undefined);
});

/** The payloads an `after` handler of a point received. */
function recordAfter(point: string): unknown[] {
	const seen: unknown[] = [];
	plugin.after(point as never, (payload: unknown) => void seen.push(payload));
	return seen;
}

async function newType(shortName: string): Promise<string> {
	const [row] = await db
		.insert(meetingType)
		.values({ name: `Type ${shortName}`, shortName })
		.returning({ id: meetingType.id });
	return row!.id;
}

const [author] = await db
	.insert(userTable)
	.values({ name: "Writer", email: "writer@example.test", locale: "en" })
	.returning({ id: userTable.id });
const storageDir = await mkdtemp(join(tmpdir(), "tingbok-hooks-"));
const types = {
	create: await newType("Create"),
	delete: await newType("Delete"),
	attach: await newType("Attach"),
	index: await newType("Index"),
	store: await newType("Store"),
};

const make = (typeId: string, date = DATE, startNow = false) =>
	db.transaction((tx) =>
		createProtocol(
			tx,
			{ typeId, date, startNow },
			{ hooks: noHooks, actor: system },
		),
	);

const vetoReason = { reason: m.error_code_hook_aborted };

/** Whether the promise was refused with the typed error of a vetoed action. */
const vetoed = (promise: Promise<unknown>) =>
	promise.then(
		() => false,
		(error: unknown) =>
			isHttpError(error, 409) &&
			(error.body as { code: string }).code === "hook-aborted",
	);

describe("runBefore", () => {
	it("rethrows every error that is not a veto", async () => {
		const failing = {
			run: async () => {
				throw new Error("boom");
			},
		};
		await expect(
			runBefore(failing as never, "protocol.create", {}),
		).rejects.toThrow("boom");
	});

	it("answers a veto with the plugin's reason", async () => {
		const aborting = {
			run: async () => {
				throw new HookAbort(vetoReason.reason);
			},
		};
		const error = await runBefore(
			aborting as never,
			"protocol.create",
			{},
		).catch((caught: unknown) => caught);
		expect(isHttpError(error, 409)).toBe(true);
		expect((error as { body: { message: string } }).body.message).toBe(
			"A plugin refused this action.",
		);
	});
});

describe("protocol.create", () => {
	const typeId = types.create;

	it("lets a handler change the date, and delivers the after event once with the id", async () => {
		const later = Temporal.PlainDate.from("2027-01-07");
		plugin.before("protocol.create", ({ typeId: t }) =>
			t === typeId ? { date: later } : undefined,
		);
		const seen = recordAfter("protocol.create");
		const created = await db.transaction((tx) =>
			createProtocol(
				tx,
				{ typeId, date: DATE, startNow: false },
				{ hooks: harness.hooks, actor: system },
			),
		);
		expect(created.slug).toBe("create-2027-01-07");
		expect(await currentSource(db, created.id)).toContain("date: 2027-01-07");
		await harness.deliver();
		await harness.deliver();
		expect(seen).toEqual([
			{ protocolId: created.id, typeId, date: "2027-01-07" },
		]);
	});

	it("keeps the requested date when a handler patches something that is not a date", async () => {
		const own = await newType("Badpatch");
		plugin.before("protocol.create", ({ typeId: t }) =>
			t === own
				? { date: Temporal.PlainDateTime.from("2027-02-02T10:00") }
				: undefined,
		);
		const created = await db.transaction((tx) =>
			createProtocol(
				tx,
				{ typeId: own, date: DATE, startNow: false },
				{ hooks: harness.hooks, actor: system },
			),
		);
		expect(created.slug).toBe("badpatch-2026-12-24");
	});

	it("is refused by a veto and leaves nothing behind", async () => {
		const other = await newType("Vetoed");
		plugin.before("protocol.create", ({ typeId: t }) => {
			if (t === other) throw new HookAbort(vetoReason.reason);
		});
		expect(
			await vetoed(
				db.transaction((tx) =>
					createProtocol(
						tx,
						{ typeId: other, date: DATE, startNow: false },
						{ hooks: harness.hooks, actor: system },
					),
				),
			),
		).toBe(true);
		expect(
			await db.query.protocol.findMany({ where: { typeId: other } }),
		).toEqual([]);
	});
});

describe("protocol.delete", () => {
	const typeId = types.delete;

	it("vetoes before and delivers the after event once", async () => {
		const seen = recordAfter("protocol.delete");
		const keep = await make(typeId, Temporal.PlainDate.from("2026-01-01"));
		const go = await make(typeId, Temporal.PlainDate.from("2026-01-02"));
		plugin.before("protocol.delete", ({ protocolId }) => {
			if (protocolId === keep.id) throw new HookAbort(vetoReason.reason);
		});
		const remove = (id: string, withRequest = false) =>
			db.transaction((tx) =>
				deleteProtocol(tx, id, {
					hooks: harness.hooks,
					reconcile: async () => {},
					actor: system,
					...(withRequest
						? { request: { ip: "192.0.2.1", userAgent: "Vitest" } }
						: {}),
				}),
			);
		expect(await vetoed(remove(keep.id))).toBe(true);
		expect(
			await db.query.protocol.findFirst({ where: { id: keep.id } }),
		).toBeTruthy();
		expect(await remove(go.id, true)).toBe(true);
		const quiet = await make(typeId, Temporal.PlainDate.from("2026-01-03"));
		expect(await remove(quiet.id)).toBe(true);
		expect(
			await db.query.protocol.findFirst({ where: { id: go.id } }),
		).toBeUndefined();
		const audit = await db.query.auditLog.findFirst({
			where: { targetId: go.id, action: "core:protocol.deleted" },
		});
		expect(audit).toBeTruthy();
		await harness.deliver();
		await harness.deliver();
		expect(seen).toEqual([
			{ protocolId: go.id, typeId },
			{ protocolId: quiet.id, typeId },
		]);
	});

	it("answers false for a protocol that does not exist", async () => {
		expect(
			await db.transaction((tx) =>
				deleteProtocol(tx, "00000000-0000-4000-8000-0000000000aa", {
					hooks: harness.hooks,
					reconcile: async () => {},
					actor: system,
				}),
			),
		).toBe(false);
	});
});

describe("type.save", () => {
	const settings: Settings = {
		name: "Saved",
		shortName: "SV",
		anonymousRead: false,
		indexing: "inherit",
		recurrence: null,
		defaultStartTime: null,
		defaultDuration: null,
		agendaStart: [],
		agendaEnd: [],
		fields: [],
		templateId: null,
	};

	it("emits after a creation and an update, and a handler vetoes an update", async () => {
		const seen = recordAfter("type.save");
		const change = { hooks: harness.hooks, actor: system };
		const id = await db.transaction((tx) =>
			createMeetingType(tx, { name: "Fresh", shortName: "FR" }, "en", change),
		);
		expect(
			await db.transaction((tx) => updateMeetingType(tx, id, settings, change)),
		).toBe(true);
		plugin.before("type.save", ({ typeId }) => {
			if (typeId === id) throw new HookAbort(vetoReason.reason);
		});
		expect(
			await vetoed(
				db.transaction((tx) =>
					updateMeetingType(tx, id, { ...settings, name: "Blocked" }, change),
				),
			),
		).toBe(true);
		expect(
			(await db.query.meetingType.findFirst({ where: { id } }))?.name,
		).toBe("Saved");
		await harness.deliver();
		await harness.deliver();
		expect(seen).toEqual([{ typeId: id }, { typeId: id }]);
	});
});

describe("type.access-changed", () => {
	it("emits once for each change of the lists, and not for the same groups in another order", async () => {
		const seen = recordAfter("type.access-changed");
		const change = { hooks: harness.hooks, actor: system };
		const id = await db.transaction((tx) =>
			createMeetingType(tx, { name: "Access", shortName: "AC" }, "en", change),
		);
		const none = { public: [], internal: [], editorial: [], manage: [] };
		const replace = (lists: Partial<Record<keyof typeof none, string[]>>) =>
			db.transaction((tx) =>
				replaceAccessLists(tx, id, { ...none, ...lists }, change),
			);
		const emitted = async () => {
			await harness.deliver();
			return seen.splice(0);
		};

		await replace({});
		expect(await emitted()).toEqual([]);
		await replace({ public: ["board", "staff"] });
		expect(await emitted()).toEqual([{ typeId: id }]);
		await replace({ public: ["staff", "board", "staff"] });
		expect(await emitted()).toEqual([]);
		// One group replaced, one moved to another list, one removed.
		await replace({ public: ["board", "guests"] });
		await replace({ public: ["board"], internal: ["guests"] });
		await replace({ public: ["board"] });
		expect(await emitted()).toHaveLength(3);
	});
});

describe("attachment.upload and attachment.delete", () => {
	const typeId = types.attach;
	const storage = createLocalStorage({
		dir: storageDir,
		linkKey: "hooks-test-key",
		clock: () => Temporal.Now.instant(),
	});
	const clock = () => Temporal.Now.instant();
	const deps = {
		hooks: harness.hooks,
		clock,
		files: { database: db, storage, pendingGraceSeconds: 3600, clock },
	};
	const upload = (protocolId: string, name: string) =>
		uploadAttachment(deps, {
			protocolId,
			typeId,
			name,
			access: "internal",
			declaredMime: "application/pdf",
			body: (async function* () {
				yield new TextEncoder().encode("%PDF-1.4");
			})(),
			policy: DEFAULT_UPLOAD_POLICY,
			renameIfTaken: false,
			actor: system,
			request: {},
		});

	it("lets a handler rename or veto an upload, and delivers both after events once", async () => {
		const uploads = recordAfter("attachment.upload");
		const deletes = recordAfter("attachment.delete");
		const { id: protocolId } = await make(
			typeId,
			Temporal.PlainDate.from("2026-02-01"),
		);
		plugin.before("attachment.upload", ({ name }) =>
			name === "draft.pdf"
				? { name: "final.pdf" }
				: name === "secret.pdf"
					? (() => {
							throw new HookAbort(vetoReason.reason);
						})()
					: undefined,
		);
		const stored = await upload(protocolId, "draft.pdf");
		expect(stored.name).toBe("final.pdf");
		expect(await vetoed(upload(protocolId, "secret.pdf"))).toBe(true);
		expect(
			await db.query.protocolAttachment.findMany({ where: { protocolId } }),
		).toHaveLength(1);
		expect(
			await db.transaction((tx) =>
				deleteAttachment(tx, deps, {
					protocolId,
					attachmentId: stored.id,
					actor: system,
					request: {},
				}),
			),
		).toBe(true);
		await harness.deliver();
		await harness.deliver();
		expect(uploads).toEqual([
			{ protocolId, typeId, name: "final.pdf", attachmentId: stored.id },
		]);
		expect(deletes).toEqual([{ protocolId, attachmentId: stored.id }]);
	});
});

describe("document.indexed and protocol.update-meta", () => {
	const typeId = types.index;

	it("emit after the indexing, and update-meta only when the schedule changed", async () => {
		const indexed = recordAfter("document.indexed");
		const meta = recordAfter("protocol.update-meta");
		const { id } = await make(
			typeId,
			Temporal.PlainDate.from("2026-03-01"),
			true,
		);
		const store = createCollabStore({
			database: db,
			bus: { publish: async () => {} },
			jobs: { enqueue: async () => null },
			recordAttribution: async () => {},
		});
		const deps = {
			database: db,
			registry: () => coreRegistry(),
			appendIn: store.appendIn,
			afterCommit: () => {},
			hooks: harness.hooks,
			context: async () => ({ locale: "en", timeZone: "UTC" }),
		};
		await indexProtocol(deps, id);
		await indexProtocol(deps, id);
		await harness.deliver();
		await harness.deliver();
		expect(indexed).toHaveLength(2);
		expect(meta).toEqual([{ protocolId: id, typeId, date: "2026-03-01" }]);
	});

	it("reports a schedule that was removed as a change without a date", async () => {
		const { id } = await make(
			typeId,
			Temporal.PlainDate.from("2026-03-03"),
			true,
		);
		const meta = recordAfter("protocol.update-meta");
		const store = createCollabStore({
			database: db,
			bus: { publish: async () => {} },
			jobs: { enqueue: async () => null },
			recordAttribution: async () => {},
		});
		const deps = {
			database: db,
			registry: () => coreRegistry(),
			appendIn: store.appendIn,
			afterCommit: () => {},
			hooks: harness.hooks,
			context: async () => ({ locale: "en", timeZone: "UTC" }),
		};
		await indexProtocol(deps, id);
		const { doc } = await store.load(id);
		const source = doc.get("source") as unknown as {
			delete(at: number, length: number): void;
			toString(): string;
		};
		const before = Y.encodeStateVector(doc);
		source.delete(0, source.toString().length);
		await store.append(id, Y.encodeStateAsUpdate(doc, before), system);
		await indexProtocol(deps, id);
		await harness.deliver();
		expect(meta.at(-1)).toEqual({ protocolId: id, typeId });
	});

	it("reports a timed schedule as a date and time", async () => {
		const meta = recordAfter("protocol.update-meta");
		const { id } = await make(
			typeId,
			Temporal.PlainDate.from("2026-03-02"),
			true,
		);
		const store = createCollabStore({
			database: db,
			bus: { publish: async () => {} },
			jobs: { enqueue: async () => null },
			recordAttribution: async () => {},
		});
		const { doc } = await store.load(id);
		const source = doc.get("source") as unknown as {
			insert(at: number, text: string): void;
			delete(at: number, length: number): void;
		};
		const before = Y.encodeStateVector(doc);
		source.delete(0, source.toString().length);
		source.insert(0, "---\ndate: 2026-03-02 18:00\n---\n");
		await store.append(id, Y.encodeStateAsUpdate(doc, before), system);
		await indexProtocol(
			{
				database: db,
				registry: () => coreRegistry(),
				appendIn: store.appendIn,
				afterCommit: () => {},
				hooks: harness.hooks,
				context: async () => ({ locale: "en", timeZone: "UTC" }),
			},
			id,
		);
		await harness.deliver();
		expect(meta.at(-1)).toMatchObject({
			protocolId: id,
			date: "2026-03-02T18:00:00",
		});
	});
});

describe("document.before-store", () => {
	const typeId = types.store;
	const person = { kind: "user", userId: author!.id } as const;

	function storeWith(active: boolean) {
		return createCollabStore({
			database: db,
			bus: { publish: async () => {} },
			jobs: { enqueue: async () => null },
			recordAttribution: async () => {},
			beforeStore: {
				active: () => active,
				run: async (payload) =>
					(
						(await harness.hooks.run(
							"document.before-store",
							payload,
						)) as typeof payload
					).text,
			},
		});
	}

	/** An update that inserts `text` into the document as it is now. */
	async function typed(
		store: ReturnType<typeof storeWith>,
		id: string,
		text: string,
	) {
		const { doc } = await store.load(id);
		const before = Y.encodeStateVector(doc);
		const source = doc.get("source") as unknown as {
			insert(at: number, text: string): void;
			toString(): string;
		};
		source.insert(source.toString().length, text);
		return Y.encodeStateAsUpdate(doc, before);
	}

	it("lets a handler change the text, stores the change as the server's edit, and can veto", async () => {
		const { id } = await make(typeId, Temporal.PlainDate.from("2026-04-01"));
		const store = storeWith(true);
		plugin.before("document.before-store", ({ text }) => {
			if (text.includes("FORBIDDEN")) throw new HookAbort(vetoReason.reason);
			return text.includes("teh")
				? { text: text.replace("teh", "the") }
				: undefined;
		});
		await store.append(id, await typed(store, id, "teh end\n"), person);
		expect(await currentSource(db, id)).toContain("the end\n");
		const updates = await db.query.documentUpdate.findMany({
			where: { protocolId: id },
			orderBy: { id: "asc" },
		});
		expect(updates.map((u) => u.actorKind)).toEqual([
			"system",
			"user",
			"system",
		]);

		await store.append(id, await typed(store, id, "fine\n"), person);
		expect(
			await db.query.documentUpdate.findMany({ where: { protocolId: id } }),
		).toHaveLength(4);

		const before = await currentSource(db, id);
		await expect(
			store.append(id, await typed(store, id, "FORBIDDEN\n"), person),
		).rejects.toBeInstanceOf(HookAbort);
		expect(await currentSource(db, id)).toBe(before);
	});

	it("leaves the server's own edits and a store without handlers alone", async () => {
		const { id } = await make(typeId, Temporal.PlainDate.from("2026-04-02"));
		const active = storeWith(true);
		await active.append(id, await typed(active, id, "teh own\n"), system);
		expect(await currentSource(db, id)).toContain("teh own");
		const idle = storeWith(false);
		await idle.append(id, await typed(idle, id, "FORBIDDEN\n"), person);
		expect(await currentSource(db, id)).toContain("FORBIDDEN");
	});

	it("leaves a missing protocol to the insert", async () => {
		const store = storeWith(true);
		await expect(
			store.append(
				"00000000-0000-4000-8000-0000000000bb",
				new Uint8Array(),
				person,
			),
		).rejects.toThrow();
	});
});

describe("time.timezone", () => {
	it("lets a plugin give one protocol its own zone", async () => {
		plugin.resolve("time.timezone", ({ protocolId }) =>
			protocolId === "berlin-protocol" ? "Europe/Berlin" : undefined,
		);
		connectTimezoneHook(harness.engine);
		expect(await getTimezone({ protocol: { id: "berlin-protocol" } })).toBe(
			"Europe/Berlin",
		);
		expect(await getTimezone({ protocol: { id: "other" } })).toBe("UTC");
	});
});

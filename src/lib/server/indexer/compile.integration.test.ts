vi.mock("../jobs/index.ts", () => ({
	jobs: () => ({ enqueue: async () => "job" }),
}));
import * as Y from "@y/y";
import * as v from "valibot";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { SyntaxNode } from "@tingbok/plugin-sdk";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { createCollabStore, seedDocument } from "../collab/store.ts";
import { COMPILE_PAUSE } from "../collab/keys.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { eq } from "drizzle-orm";
import { documentUpdate, protocol } from "../db/schema/index.ts";
import {
	compactDocument,
	currentSource,
	newestUpdateId,
} from "../protocol-access/document.ts";
import { deleteProtocol } from "../protocols/delete.ts";
import { changeStatus, performAction } from "../protocols/status.ts";
import {
	compileJobs,
	compileProtocol,
	COMPILE_JOB,
	enqueueCompile,
	reconcileDeleted,
} from "./compile.ts";
import { indexProtocol, type IndexerDeps } from "./index.ts";

useLocale("en");
const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 8);
afterAll(close);

// raw-sql: a meeting type, the parent of every protocol in these tests.
const [type] = await database.sql`
	INSERT INTO meeting_type (name, short_name) VALUES ('Board', 'BM') RETURNING id`;
const typeId = type!.id as string;

const store = createCollabStore({
	database: db,
	bus: { publish: async () => {} },
	jobs: { enqueue: async () => null },
	recordAttribution: async () => {},
});

let counter = 0;
async function newProtocol(
	text: string,
	status: "planned" | "in-progress" | "draft" = "in-progress",
): Promise<string> {
	counter += 1;
	// raw-sql: a protocol with a fresh slug and the given status (a draft has been drafted).
	const [row] = await database.sql`
		INSERT INTO protocol (slug, type_id, status, drafted_at)
		VALUES (${`bm-2026-11-${String(counter).padStart(2, "0")}`}, ${typeId}, ${status},
			${status === "draft" ? "2026-11-01T10:00:00Z" : null})
		RETURNING id`;
	const id = row!.id as string;
	await db.transaction((tx) => seedDocument(tx, id, text));
	return id;
}

async function type_(protocolId: string, text: string): Promise<void> {
	const { doc } = await store.load(protocolId);
	const before = Y.encodeStateVector(doc);
	const source = doc.get("source") as Y.Node;
	source.delete(0, source.length);
	source.insert(0, text);
	await store.append(protocolId, Y.encodeStateAsUpdate(doc, before), {
		kind: "system",
	});
}

/** The items of the test plugin: the IDs of the tasks per protocol. */
const items = new Map<string, string[]>();
let sequence = 0;
let failNext = false;
const modes: string[] = [];

const liveCalls: string[] = [];
const registry = createSyntaxRegistry([
	{
		pluginId: "test:live",
		contribution: {
			lang: "live",
			bare: "yaml",
			body: "markdown",
			schema: v.looseObject({}),
			index: async (_tree, ctx) => {
				liveCalls.push(ctx.mode);
			},
		},
	},
	{
		pluginId: "test:plain",
		contribution: {
			lang: "plain",
			bare: "yaml",
			body: "markdown",
			schema: v.looseObject({}),
		},
	},
	{
		pluginId: "test:tasks",
		contribution: {
			lang: "task",
			schema: v.looseObject({}),
			identity: {
				namespace: "T",
				taskLines: true,
				activation: "compile",
				assign: async () => {
					sequence += 1;
					return `T-${sequence}`;
				},
			},
			index: async (tree, ctx) => {
				modes.push(ctx.mode);
				if (failNext) {
					failNext = false;
					throw new Error("crash");
				}
				const ids: string[] = [];
				const walk = (node: SyntaxNode) => {
					const id = (node.attributes as { id?: string } | undefined)?.id;
					if (node.type === "listItem" && id !== undefined) ids.push(id);
					node.children?.forEach(walk);
				};
				walk(tree);
				items.set(ctx.protocolId, ids);
			},
		},
	},
]);

const events: unknown[] = [];
function deps(overrides: Partial<IndexerDeps> = {}): IndexerDeps {
	return {
		database: db,
		registry: () => registry,
		appendIn: (tx, protocolId, update, author) =>
			store.appendIn(tx, protocolId, update, author),
		afterCommit: () => {},
		hooks: {
			run: async (point: string, payload: unknown) => {
				events.push({ point, payload });
			},
		} as IndexerDeps["hooks"],
		context: async () => ({ locale: "en", timeZone: "Europe/Berlin" }),
		...overrides,
	};
}

const read = (id: string) => db.query.protocol.findFirst({ where: { id } });
const TEXT = "## Items\n\n- [ ] first\n- [ ] second\n";

describe("compiling a protocol", () => {
	it("gives no IDs and no items before the compile, and writes both at the compile", async () => {
		const id = await newProtocol(TEXT);
		await indexProtocol(deps(), id);
		expect(await currentSource(db, id)).not.toContain("T-");
		expect(items.get(id)).toBeUndefined();

		liveCalls.length = 0;
		const clock = () => Temporal.Instant.from("2026-12-01T09:00:00Z");
		const result = await compileProtocol(deps(), id, {
			clock,
			actor: { kind: "user", id: "00000000-0000-4000-8000-0000000000e1" },
			request: { ip: "192.0.2.1" },
		});

		expect(result).toMatchObject({ status: "compiled", idsAssigned: 2 });
		const source = await currentSource(db, id);
		expect(source).toMatch(/first.*T-\d+/);
		expect(items.get(id)).toHaveLength(2);
		expect(modes.at(-1)).toBe("compile");
		// The live-activated handler is not part of a compile.
		expect(liveCalls).toEqual([]);
		const row = await read(id);
		expect(row?.compiledAt?.toString()).toBe("2026-12-01T09:00:00Z");
		expect(row?.compiledUpToId).toBeGreaterThan(0);
		const audit = await db.query.auditLog.findFirst({
			where: { targetId: id, action: "core:protocol.compiled" },
		});
		expect(audit).toBeTruthy();
	});

	it("tells this instance's open rooms only about a compile that assigned IDs", async () => {
		const id = await newProtocol(TEXT);
		const afterCommit = vi.fn();
		await compileProtocol(deps({ afterCommit }), id);
		expect(afterCommit).toHaveBeenCalledExactlyOnceWith(id);
		await compileProtocol(deps({ afterCommit }), id);
		expect(afterCommit).toHaveBeenCalledOnce();
	});

	it("updates the items at a recompile and drops the removed ones", async () => {
		const id = await newProtocol(TEXT);
		await compileProtocol(deps(), id);
		const [first] = items.get(id)!;
		await type_(
			id,
			(await currentSource(db, id)).replace(/- \[ \] second.*\n/, ""),
		);
		await compileProtocol(deps(), id);
		expect(items.get(id)).toEqual([first]);
		const again = await compileProtocol(deps(), id);
		expect(again).toMatchObject({ status: "compiled", idsAssigned: 0 });
	});

	it("runs protocol.before-compile first, only for a protocol that takes edits", async () => {
		const id = await newProtocol(TEXT);
		events.length = 0;
		await compileProtocol(deps(), id);
		expect(events.map((event) => (event as { point: string }).point)).toEqual([
			"protocol.before-compile",
			"protocol.compiled",
		]);
		events.length = 0;
		await compileProtocol(deps(), await newProtocol(TEXT, "planned"));
		expect(events).toEqual([]);
	});

	it("skips a planned protocol and a missing one", async () => {
		const id = await newProtocol(TEXT, "planned");
		expect(await compileProtocol(deps(), id)).toEqual({ status: "skipped" });
		expect(
			await compileProtocol(deps(), "00000000-0000-4000-8000-0000000000aa"),
		).toEqual({ status: "missing" });
	});

	it("runs two concurrent compiles one after the other, assigning each ID once", async () => {
		const id = await newProtocol(TEXT);
		const before = sequence;
		await Promise.all([
			compileProtocol(deps(), id),
			compileProtocol(deps(), id),
		]);
		expect(sequence - before).toBe(2);
		const source = await currentSource(db, id);
		expect(source.match(/T-\d+/g)).toHaveLength(2);
	});

	it("is completed by the next run after a crash", async () => {
		const id = await newProtocol(TEXT);
		failNext = true;
		await expect(compileProtocol(deps(), id)).rejects.toThrow("crash");
		expect(await currentSource(db, id)).not.toContain("T-");
		expect((await read(id))?.compiledAt).toBeNull();
		await compileProtocol(deps(), id);
		expect(items.get(id)).toHaveLength(2);
		expect((await read(id))?.compiledAt).not.toBeNull();
	});

	it("reconciles against an empty text when the protocol is deleted", async () => {
		const id = await newProtocol(TEXT);
		await compileProtocol(deps(), id);
		expect(items.get(id)).toHaveLength(2);
		await db.transaction((tx) => reconcileDeleted(deps(), tx, id));
		expect(items.get(id)).toEqual([]);

		const other = await newProtocol(TEXT);
		await compileProtocol(deps(), other);
		await db.transaction((tx) =>
			deleteProtocol(tx, other, {
				hooks: deps().hooks,
				actor: { kind: "system" },
				reconcile: (inner, protocolId) =>
					reconcileDeleted(deps(), inner, protocolId),
			}),
		);
		expect(items.get(other)).toEqual([]);
		expect(await read(other)).toBeUndefined();
	});

	it("defines a keyed job that compiles, and enqueues it once per protocol", async () => {
		const id = await newProtocol(TEXT);
		const [job] = compileJobs(deps(), () => ({ enqueue: async () => null }));
		expect(job).toMatchObject({ name: COMPILE_JOB, keyed: true });
		await (job!.handler as (data: object) => Promise<void>)({
			protocolId: id,
		});
		expect(items.get(id)).toHaveLength(2);

		const calls: unknown[][] = [];
		await db.transaction((tx) =>
			enqueueCompile(
				{
					enqueue: async (...args) => {
						calls.push(args);
						return null;
					},
				},
				tx,
				id,
			),
		);
		expect(calls[0]).toMatchObject([
			COMPILE_JOB,
			{ protocolId: id },
			{ singletonKey: id },
		]);
	});
});

describe("the compile job while somebody types", () => {
	const enqueued: unknown[][] = [];
	const clock = new FakeClock("2026-11-05T18:00:00Z");
	const run = (data: object) => {
		const [job] = compileJobs(
			deps(),
			() => ({
				enqueue: async (...args) => {
					enqueued.push(args);
					return "job";
				},
			}),
			clock.now,
		);
		return (job!.handler as (data: object) => Promise<void>)(data);
	};

	/** Stores an update of a person, typed the given number of seconds ago. */
	async function typed(protocolId: string, secondsAgo: number) {
		await db.insert(documentUpdate).values({
			protocolId,
			update: Y.encodeStateAsUpdate(new Y.Doc()),
			actorKind: "user",
			createdAt: clock.now().subtract({ seconds: secondsAgo }),
		});
	}

	it("waits for a pause, and compiles after it", async () => {
		enqueued.length = 0;
		const id = await newProtocol(TEXT);
		await typed(id, 1);
		await run({ protocolId: id });
		expect(items.get(id)).toBeUndefined();
		expect(enqueued).toEqual([
			[
				COMPILE_JOB,
				{ protocolId: id, waitUntil: "2026-11-05T18:00:15Z" },
				{ singletonKey: id, delay: COMPILE_PAUSE },
			],
		]);
		clock.advance({ seconds: 2 });
		await run(enqueued[0]![1] as object);
		expect(items.get(id)).toHaveLength(2);
		expect(enqueued).toHaveLength(1);
	});

	it("keeps the end of the wait, and compiles then although people still type", async () => {
		enqueued.length = 0;
		const id = await newProtocol(TEXT);
		const waitUntil = clock.now().add({ seconds: 5 }).toString();
		await typed(id, 0);
		await run({ protocolId: id, waitUntil });
		expect(enqueued[0]![1]).toEqual({ protocolId: id, waitUntil });
		clock.advance({ seconds: 5 });
		await typed(id, 0);
		await run({ protocolId: id, waitUntil });
		expect(enqueued).toHaveLength(1);
		expect(items.get(id)).toHaveLength(2);
	});
});

describe("an ID assigned while a line is typed", () => {
	it("comes after the letters typed at the same time", async () => {
		// Yjs decides such a tie by the client ID, which is random for a person: try several.
		for (let i = 0; i < 12; i++) {
			const id = await newProtocol("- [ ] Call the printe");
			const { doc } = await store.load(id);
			const source = doc.get("source") as Y.Node;
			source.insert(source.length, "r");
			const letter = Y.encodeStateAsUpdate(doc);
			await compileProtocol(deps(), id);
			await store.append(id, letter, { kind: "system" });
			const merged = (await store.load(id)).doc.get("source") as Y.Node;
			expect(merged.toString()).toMatch(
				/^- \[ \] Call the printer \{#T-\d+\}\n?$/,
			);
		}
	});
});

describe("the newest update of a text", () => {
	it("is the newest update, the compacted state's, or 0", async () => {
		const id = await newProtocol(TEXT);
		const newest = await newestUpdateId(db, id);
		expect(newest).toBeGreaterThan(0);
		await compactDocument(db, id);
		expect(await newestUpdateId(db, id)).toBe(newest);
		const empty = await newProtocol(TEXT);
		await db.delete(documentUpdate).where(eq(documentUpdate.protocolId, empty));
		expect(await newestUpdateId(db, empty)).toBe(0);
	});
});

describe("the status of a protocol", () => {
	const actor = { kind: "system" } as const;
	const change = (extra = {}) => ({ hooks: deps().hooks, actor, ...extra });

	it("sets drafted_at once and keeps it through reopening", async () => {
		const id = await newProtocol(TEXT, "planned");
		events.length = 0;
		await db.transaction((tx) =>
			changeStatus(tx, id, "in-progress", {
				...change(),
				request: { ip: "192.0.2.1" },
			}),
		);
		const first = Temporal.Instant.from("2026-12-02T08:00:00Z");
		const drafted = await db.transaction((tx) =>
			changeStatus(tx, id, "draft", change({ clock: () => first })),
		);
		expect(drafted).toMatchObject({
			from: "in-progress",
			to: "draft",
			version: 3,
		});
		await db.transaction((tx) => changeStatus(tx, id, "in-progress", change()));
		await db.transaction((tx) =>
			changeStatus(
				tx,
				id,
				"draft",
				change({ clock: () => Temporal.Instant.from("2026-12-09T08:00:00Z") }),
			),
		);
		expect((await read(id))?.draftedAt?.toString()).toBe(first.toString());
		expect(events).toContainEqual({
			point: "protocol.status-change",
			payload: { protocolId: id, from: "draft", to: "in-progress" },
		});
		const audit = await db.query.auditLog.findMany({
			where: { targetId: id, action: "core:protocol.status-changed" },
		});
		expect(audit).toHaveLength(4);
	});

	it("keeps drafted_at when a published protocol is unpublished", async () => {
		const id = await newProtocol(TEXT, "draft");
		// raw-sql: a published protocol with its frozen copies.
		await database.sql`
			UPDATE protocol SET status = 'published', published_at = now(),
				published_markdown = 'x', published_markdown_public = 'x' WHERE id = ${id}`;
		await db.transaction((tx) => changeStatus(tx, id, "draft", change()));
		expect((await read(id))?.draftedAt?.toString()).toBe(
			"2026-11-01T10:00:00Z",
		);
	});

	it("refuses a change that lost the compare-and-set to a concurrent one", async () => {
		const id = await newProtocol(TEXT, "planned");
		let release!: () => void;
		const held = new Promise<void>((resolve) => (release = resolve));
		let locked!: () => void;
		const lockTaken = new Promise<void>((resolve) => (locked = resolve));
		// A concurrent writer holds the row (and will bump its version) while the change reads it.
		const writer = db.transaction(async (tx) => {
			await tx.update(protocol).set({ version: 2 }).where(eq(protocol.id, id));
			locked();
			await held;
		});
		await lockTaken;
		const loser = db.transaction((tx) =>
			changeStatus(tx, id, "in-progress", change()),
		);
		const outcome = loser.then(
			() => "fulfilled",
			(error: { body?: { code?: string } }) => error.body?.code,
		);
		await new Promise((resolve) => setTimeout(resolve, 300));
		release();
		await writer;
		expect(await outcome).toBe("protocol-changed");
	});

	it("rejects invalid transitions, a missing protocol and a stale version", async () => {
		const id = await newProtocol(TEXT, "planned");
		const run = (to: "draft" | "in-progress", extra = {}) =>
			db.transaction((tx) => changeStatus(tx, id, to, change(extra)));
		await expect(run("draft")).rejects.toMatchObject({
			body: { code: "invalid-transition" },
		});
		await expect(
			run("in-progress", { expectedVersion: 7 }),
		).rejects.toMatchObject({
			body: { code: "protocol-changed" },
		});
		await expect(
			db.transaction((tx) =>
				changeStatus(
					tx,
					"00000000-0000-4000-8000-0000000000aa",
					"draft",
					change(),
				),
			),
		).rejects.toMatchObject({ body: { code: "protocol-not-found" } });
		expect((await read(id))?.status).toBe("planned");
	});

	it("performs the header actions and queues one compile", async () => {
		const id = await newProtocol(TEXT, "planned");
		const queued: string[] = [];
		const act = (action: "start" | "compile" | "reopen", extra = {}) =>
			db.transaction((tx) =>
				performAction(tx, id, action, {
					...change(extra),
					enqueueCompile: async (_tx, protocolId) => {
						queued.push(protocolId);
					},
				}),
			);
		await act("start");
		await act("compile");
		expect((await read(id))?.status).toBe("draft");
		await act("compile");
		await act("reopen");
		expect((await read(id))?.status).toBe("in-progress");
		expect(queued).toEqual([id, id]);
		await act("compile", { expectedVersion: (await read(id))!.version });
	});

	it("refuses to compile a planned protocol and a stale draft", async () => {
		const id = await newProtocol(TEXT, "planned");
		const act = (extra = {}) =>
			db.transaction((tx) =>
				performAction(tx, id, "compile", {
					...change(extra),
					enqueueCompile: async () => {},
				}),
			);
		await expect(act()).rejects.toMatchObject({
			body: { code: "invalid-transition" },
		});
		const draft = await newProtocol(TEXT, "draft");
		await expect(
			db.transaction((tx) =>
				performAction(tx, draft, "compile", {
					...change({ expectedVersion: 9 }),
					enqueueCompile: async () => {},
				}),
			),
		).rejects.toMatchObject({ body: { code: "protocol-changed" } });
		await expect(
			db.transaction((tx) =>
				performAction(tx, "00000000-0000-4000-8000-0000000000aa", "compile", {
					...change(),
					enqueueCompile: async () => {},
				}),
			),
		).rejects.toMatchObject({ body: { code: "protocol-not-found" } });
	});
});

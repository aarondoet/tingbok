import * as Y from "@y/y";
import {
	buildRegistry,
	requireProtocolAccess,
} from "@tingbok/plugin-sdk/runtime";
import * as v from "valibot";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { createSyntaxRegistry } from "../../syntax/registry.ts";
import { auditAgendaRestructured } from "../audit/core.ts";
import { createCollabStore } from "../collab/store.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { corePermissions } from "../permissions/core.ts";
import { createPolicy } from "../permissions/policy.ts";
import { loadTypeAccess } from "../permissions/type-access.ts";
import type { Actor } from "../permissions/types.ts";
import { readDocument, SOURCE_TEXT } from "./document.ts";
import { pluginWrites } from "./plugin-writes.ts";

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
const { db, close } = connect(dbConnectionOptions(config.db), 4);
afterAll(close);
await migrateDatabase(config.db);

// raw-sql: a meeting type with its access lists, written as an admin would.
const [board] = await database.sql`
	INSERT INTO meeting_type (name, short_name) VALUES ('Board', 'BM') RETURNING id`;
const boardId = board!.id as string;
await database.sql`
	INSERT INTO meeting_type_access (type_id, level, group_name) VALUES
		(${boardId}, 'public', 'member'),
		(${boardId}, 'editorial', 'recorder'),
		(${boardId}, 'manage', 'chair')`;
// raw-sql: the users the cases act as.
const [recorder, chair, member] = await database.sql`
	INSERT INTO "user" (name, email, locale) VALUES
		('Recorder', 'recorder@example.test', 'en'),
		('Chair', 'chair@example.test', 'en'),
		('Member', 'member@example.test', 'en')
	RETURNING id`.then((rows) => rows.map((row) => row.id as string));

const noop = async () => {};
const store = createCollabStore({
	database: db,
	bus: { publish: noop } as never,
	jobs: { enqueue: noop } as never,
	recordAttribution: noop,
	recordAgendaRestructured: (tx, change) => auditAgendaRestructured(tx, change),
});
const as = (id: string, group: string): Actor => ({
	kind: "user",
	id,
	groups: new Set([group]),
});
const RECORDER = as(recorder!, "recorder");
const CHAIR = as(chair!, "chair");
const MEMBER = as(member!, "member");
const SYSTEM: Actor = { kind: "system" };
const PLUGIN = "test:writer";

const policy = createPolicy({
	registry: buildRegistry([corePermissions]),
	types: await loadTypeAccess(db),
	adminGroup: "admin",
});
const registry = createSyntaxRegistry([
	{
		pluginId: "test:notes",
		contribution: {
			lang: "note",
			body: "text",
			schema: v.looseObject({}),
		},
	},
	{
		pluginId: "test:boxes",
		contribution: {
			lang: "box",
			body: "markdown",
			schema: v.looseObject({}),
		},
	},
]);
const afterCommit = vi.fn();
beforeEach(() => afterCommit.mockClear());

const writesOf = (actor: Actor, declared: readonly "edit"[] = ["edit"]) =>
	pluginWrites({
		database: db,
		loadPolicy: async () => policy,
		registry: () => registry,
		appendIn: store.appendIn,
		afterCommit,
		pluginId: PLUGIN,
		actor: () => actor,
		demand: (right, current) =>
			requireProtocolAccess(PLUGIN, declared, right, current),
	});

const TEXT =
	"---\ndate: 2026-12-24\n---\n\n## Opening\n\nWelcome.\n\n## Staff {internal}\n\nSecret.\n";

let counter = 0;
async function newProtocol({ text = TEXT, locked = false } = {}) {
	counter += 1;
	// raw-sql: a protocol row, with the lock the case needs.
	const [row] = await database.sql`
		INSERT INTO protocol (slug, type_id, agenda_locked_at)
		VALUES (${`bm-2026-12-${String(counter).padStart(2, "0")}`}, ${boardId}, ${locked ? "2026-12-24T18:00:00Z" : null})
		RETURNING id`;
	const id = row!.id as string;
	const doc = new Y.Doc();
	doc.get(SOURCE_TEXT).insert(0, text);
	await store.append(id, Y.encodeStateAsUpdate(doc), { kind: "system" });
	return id;
}
const sourceOf = (protocolId: string): Promise<string> =>
	db.transaction(async (tx) => {
		const { doc } = await readDocument(tx, protocolId);
		return doc.get(SOURCE_TEXT).toString() as string;
	});
const auditOf = (protocolId: string) =>
	db.query.auditLog.findMany({
		columns: { action: true, actorKind: true, actorId: true, metadata: true },
		where: { targetId: protocolId },
		orderBy: { seq: "asc" },
	});
const refusal = (code: string) => ({ body: { code } });

describe("a plugin's edit of a protocol", () => {
	it("writes what the change leaves in the draft, as the user's edit, and the audit log names the plugin", async () => {
		const protocolId = await newProtocol();
		await expect(
			writesOf(RECORDER).edit({
				protocolId,
				change: (draft) => {
					expect(draft.agenda.map(({ title }) => title)).toEqual([
						"Opening",
						"Staff",
					]);
					draft.setFrontMatter("place", "Hall");
					draft.addItem({
						title: "Budget",
						content: "Plans.",
						after: "opening",
					});
				},
			}),
		).resolves.toEqual({ changed: true });
		expect(await sourceOf(protocolId)).toBe(
			"---\ndate: 2026-12-24\nplace: Hall\n---\n\n## Opening\n\nWelcome.\n\n## Budget\n\nPlans.\n\n## Staff {internal}\n\nSecret.\n",
		);
		expect(afterCommit).toHaveBeenCalledWith(protocolId);
		expect(await auditOf(protocolId)).toEqual([
			{
				action: "core:protocol.edited",
				actorKind: "user",
				actorId: recorder,
				metadata: { plugin: PLUGIN },
			},
		]);
		const updates = await db.query.documentUpdate.findMany({
			columns: { userId: true, actorKind: true },
			where: { protocolId },
			orderBy: { id: "asc" },
		});
		expect(updates).toEqual([
			{ userId: null, actorKind: "system" },
			{ userId: recorder, actorKind: "user" },
		]);
	});

	it("keeps an open editor's change to another line", async () => {
		const protocolId = await newProtocol();
		const { doc } = await store.load(protocolId);
		await writesOf(RECORDER).edit({
			protocolId,
			change: (draft) => {
				draft.updateItem("opening", { title: "Start" });
				draft.updateItem("internal-1", { content: "Still secret." });
			},
		});
		const before = Y.encodeStateVector(doc);
		const text = doc.get(SOURCE_TEXT) as Y.Node;
		text.insert(text.toString().indexOf("Welcome."), "Warm ");
		await store.append(protocolId, Y.encodeStateAsUpdate(doc, before), {
			kind: "user",
			userId: chair!,
		});
		expect(await sourceOf(protocolId)).toContain(
			"## Start\n\nWarm Welcome.\n\n## Staff {internal}\n\nStill secret.\n",
		);
	});

	it("writes nothing and audits nothing when the draft is as it was, or the change throws", async () => {
		const protocolId = await newProtocol();
		const { edit } = writesOf(RECORDER);
		await expect(edit({ protocolId, change: () => {} })).resolves.toEqual({
			changed: false,
		});
		await expect(
			edit({
				protocolId,
				change: (draft) => {
					draft.setText("gone");
					throw new Error("changed my mind");
				},
			}),
		).rejects.toThrow("changed my mind");
		expect(await sourceOf(protocolId)).toBe(TEXT);
		expect(await auditOf(protocolId)).toEqual([]);
		expect(afterCommit).not.toHaveBeenCalled();
	});

	it("refuses a reader, a visitor and a key before the change sees the text", async () => {
		const protocolId = await newProtocol();
		const change = vi.fn();
		await expect(
			writesOf(MEMBER).edit({ protocolId, change }),
		).rejects.toMatchObject(refusal("forbidden"));
		await expect(
			writesOf({ kind: "anonymous" }).edit({ protocolId, change }),
		).rejects.toMatchObject(refusal("unauthenticated"));
		await expect(
			writesOf({
				kind: "token",
				id: "key",
				scopes: new Set(["core:protocol.edit"]),
			}).edit({ protocolId, change }),
		).rejects.toMatchObject(refusal("forbidden"));
		expect(change).not.toHaveBeenCalled();
	});

	it("needs the right to read internal parts beside the right to edit", async () => {
		const protocolId = await newProtocol();
		const change = vi.fn();
		const editsOnly = {
			...policy,
			can: (actor: Actor, permission: string) =>
				actor.kind === "user" && permission === "core:protocol.edit",
		} as typeof policy;
		const writes = pluginWrites({
			database: db,
			loadPolicy: async () => editsOnly,
			registry: () => registry,
			appendIn: store.appendIn,
			afterCommit,
			pluginId: PLUGIN,
			actor: () => RECORDER,
			demand: () => {},
		});
		await expect(writes.edit({ protocolId, change })).rejects.toMatchObject(
			refusal("forbidden"),
		);
		expect(change).not.toHaveBeenCalled();
		await expect(
			writes.editFrontMatter({ protocolId, key: "a", change: () => 1 }),
		).resolves.toEqual({ changed: true });
	});

	it("needs the declaration at system level, and the plugin is then the actor", async () => {
		const protocolId = await newProtocol();
		const change = { protocolId, key: "place", change: () => "Hall" };
		const undeclared = writesOf(SYSTEM, []);
		for (const refused of [
			undeclared.edit({ protocolId, change: () => {} }),
			undeclared.editFrontMatter(change),
			undeclared.editBlocks({
				protocolId,
				lang: "note",
				change: () => undefined,
			}),
			undeclared.appendToItem({
				protocolId,
				anchor: "opening",
				markdown: "x",
			}),
		]) {
			await expect(refused).rejects.toThrow('protocolAccess: ["edit"]');
		}
		// A user's own edit needs none.
		await expect(
			writesOf(RECORDER, []).editFrontMatter(change),
		).resolves.toEqual({ changed: true });
		await expect(
			writesOf(SYSTEM).edit({
				protocolId,
				change: (draft) => draft.removeItem("internal-1"),
			}),
		).resolves.toEqual({ changed: true });
		expect((await auditOf(protocolId)).at(-1)).toEqual({
			action: "core:protocol.edited",
			actorKind: "plugin",
			actorId: PLUGIN,
			metadata: {},
		});
	});

	it("holds a user to a locked agenda, but not its override and not the system", async () => {
		const protocolId = await newProtocol({ locked: true });
		const rename = (title: string) => ({
			protocolId,
			change: (draft: { updateItem(a: string, b: object): void }) =>
				draft.updateItem(
					title === "Start" ? "opening" : title === "Begin" ? "start" : "begin",
					{ title },
				),
		});
		await expect(
			writesOf(RECORDER).edit(rename("Start")),
		).rejects.toMatchObject(refusal("agenda-locked"));
		await expect(
			writesOf(RECORDER).edit({
				protocolId,
				change: (draft) => draft.updateItem("opening", { content: "Hi." }),
			}),
		).resolves.toEqual({ changed: true });
		await expect(writesOf(CHAIR).edit(rename("Start"))).resolves.toEqual({
			changed: true,
		});
		expect(await auditOf(protocolId)).toContainEqual(
			expect.objectContaining({
				action: "core:protocol.agenda-restructured",
				actorId: chair,
			}),
		);
		await expect(writesOf(SYSTEM).edit(rename("Begin"))).resolves.toEqual({
			changed: true,
		});
		expect(await sourceOf(protocolId)).toContain("## Begin\n\nHi.");
	});

	it("answers a refused call with its typed error, and a forbidden nesting too", async () => {
		const protocolId = await newProtocol();
		const { edit } = writesOf(RECORDER);
		await expect(
			edit({ protocolId, change: (draft) => draft.removeItem("nowhere") }),
		).rejects.toMatchObject(refusal("agenda-item-not-found"));
		await expect(
			edit({
				protocolId,
				change: (draft) =>
					draft.setText("````box\n```box\nInner\n```\n\nOuter\n````\n"),
			}),
		).rejects.toMatchObject(refusal("nesting-refused"));
		expect(await sourceOf(protocolId)).toBe(TEXT);
	});

	it("changes a block whose body is plain text", async () => {
		const protocolId = await newProtocol({
			text: "```note\n---\nby: anna\n---\nBring the keys\n```\n",
		});
		await writesOf(RECORDER).edit({
			protocolId,
			change: (draft) => draft.updateBlock(0, { body: "Done" }),
		});
		expect(await sourceOf(protocolId)).toBe(
			"```note\n---\nby: anna\n---\nDone\n```\n",
		);
	});

	it("refuses a published protocol", async () => {
		const protocolId = await newProtocol();
		// raw-sql: a published protocol with its frozen copies.
		await database.sql`
			UPDATE protocol SET status = 'published', drafted_at = now(), published_at = now(),
				published_markdown = '# Full', published_markdown_public = '# Public'
			WHERE id = ${protocolId}`;
		await expect(
			writesOf(SYSTEM).edit({ protocolId, change: () => {} }),
		).rejects.toMatchObject(refusal("protocol-frozen"));
	});
});

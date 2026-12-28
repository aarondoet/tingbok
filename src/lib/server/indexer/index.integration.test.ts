import * as Y from "@y/y";
import * as v from "valibot";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { SyntaxNode } from "@tingbok/plugin-sdk";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { collabJobs } from "../collab/compaction.ts";
import { seedDocument, createCollabStore } from "../collab/store.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { currentSource, SOURCE_TEXT } from "../protocol-access/document.ts";
import {
	coreRegistry,
	INDEX_JOB,
	indexerJobs,
	indexProtocol,
	REINDEX_JOB,
	staleProtocols,
	type IndexerDeps,
} from "./index.ts";

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 8);
afterAll(close);

// raw-sql: a meeting type, the parent of every protocol in these tests.
const [type] = await database.sql`
	INSERT INTO meeting_type (name, short_name) VALUES ('Board', 'BM') RETURNING id`;
const typeId = type!.id as string;

const enqueued: { name: string; data: object; options?: object }[] = [];
const store = createCollabStore({
	database: db,
	bus: { publish: async () => {} },
	jobs: {
		enqueue: async (name, data, options) => {
			enqueued.push({ name, data, options });
			return null;
		},
	},
	recordAttribution: async () => {},
});

let counter = 0;
async function newProtocol(
	text: string,
	status: "planned" | "in-progress" = "in-progress",
): Promise<string> {
	counter += 1;
	// raw-sql: a protocol with a fresh slug and the given status.
	const [row] = await database.sql`
		INSERT INTO protocol (slug, type_id, status)
		VALUES (${`bm-2026-12-${String(counter).padStart(2, "0")}`}, ${typeId}, ${status})
		RETURNING id`;
	const id = row!.id as string;
	await db.transaction((tx) => seedDocument(tx, id, text));
	return id;
}

/** A user's edit: replaces the whole text of the protocol. */
async function type_(protocolId: string, text: string): Promise<void> {
	const { doc } = await store.load(protocolId);
	const before = Y.encodeStateVector(doc);
	const source = doc.get(SOURCE_TEXT) as Y.Node;
	source.delete(0, source.length);
	source.insert(0, text);
	await store.append(protocolId, Y.encodeStateAsUpdate(doc, before), {
		kind: "system",
	});
}

const events: { name: string; payload: unknown }[] = [];
const seen: string[] = [];
let sequence = 0;

const registry = createSyntaxRegistry([
	{
		pluginId: "test:tasks",
		contribution: {
			lang: "task",
			schema: v.looseObject({}),
			identity: {
				namespace: "T",
				taskLines: true,
				assign: async () => {
					sequence += 1;
					return `T-${sequence}`;
				},
			},
			index: async (tree) => {
				const walk = (node: SyntaxNode) => {
					if (node.type === "listItem" && typeof node.status === "string") {
						seen.push(JSON.stringify(node.children).slice(0, 80));
					}
					node.children?.forEach(walk);
				};
				walk(tree);
			},
		},
	},
	{
		pluginId: "test:note",
		contribution: {
			lang: "note",
			bare: "markdown",
			body: "markdown",
			schema: v.looseObject({}),
		},
	},
]);

function deps(overrides: Partial<IndexerDeps> = {}): IndexerDeps {
	return {
		database: db,
		registry: () => coreRegistry(),
		appendIn: (tx, protocolId, update, author) =>
			store.appendIn(tx, protocolId, update, author),
		afterCommit: () => {},
		hooks: {
			run: async (point: string, payload: unknown) => {
				events.push({ name: `core:${point}`, payload });
			},
		} as IndexerDeps["hooks"],
		context: async () => ({ locale: "en", timeZone: "Europe/Berlin" }),
		...overrides,
	};
}

const read = (protocolId: string) =>
	db.query.protocol.findFirst({ where: { id: protocolId } });
const agenda = (protocolId: string) =>
	db.query.agendaItem.findMany({
		where: { protocolId },
		orderBy: { position: "asc" },
	});

describe("indexing a protocol", () => {
	it("projects the schedule, the agenda and the watermark, and emits one event", async () => {
		const id = await newProtocol(
			"---\ndate: 2026-12-24 18:30\nend: 20:00\n---\n\n## Welcome\n\n## Budget\n",
		);
		events.length = 0;

		const result = await indexProtocol(deps(), id);

		const row = await read(id);
		expect(result).toMatchObject({ status: "indexed", idsAssigned: 0 });
		expect(row?.startsAtLocal?.toString()).toBe("2026-12-24T18:30:00");
		expect(row?.endsAtLocal?.toString()).toBe("2026-12-24T20:00:00");
		expect(row?.dateOnly).toBe(false);
		expect(row?.hasInternal).toBe(false);
		expect(row?.indexedUpToId).toBeGreaterThan(0);
		expect(
			(await agenda(id)).map((a) => [a.position, a.title, a.anchor]),
		).toEqual([
			[0, "Welcome", "welcome"],
			[1, "Budget", "budget"],
		]);
		expect(events).toEqual([
			{
				name: "core:protocol.update-meta",
				payload: {
					protocolId: id,
					typeId,
					date: Temporal.PlainDateTime.from("2026-12-24T18:30:00"),
				},
			},
			{
				name: "core:document.indexed",
				payload: { protocolId: id, typeId, upToId: row?.indexedUpToId },
			},
		]);
	});

	it("follows the text when it is typed, replacing the agenda", async () => {
		const id = await newProtocol("---\ndate: 2026-12-24\n---\n\n## One\n");
		await indexProtocol(deps(), id);
		expect((await read(id))?.dateOnly).toBe(true);

		await type_(id, "---\ndate: 2026-12-25 10:00\n---\n\n## Two\n\n## Three\n");
		await indexProtocol(deps(), id);

		const row = await read(id);
		expect(row?.dateOnly).toBe(false);
		expect(row?.startsAtLocal?.toString()).toBe("2026-12-25T10:00:00");
		expect((await agenda(id)).map((a) => a.title)).toEqual(["Two", "Three"]);
	});

	it("stores the date of a planned protocol, and the new one when the meeting moves", async () => {
		const id = await newProtocol(
			"---\ndate: 2026-12-24 18:30\n---\n\n## A\n",
			"planned",
		);
		await indexProtocol(deps(), id);
		expect((await read(id))?.startsAtLocal?.toString()).toBe(
			"2026-12-24T18:30:00",
		);
		expect((await agenda(id)).length).toBe(1);

		await type_(id, "---\ndate: 2027-01-07 19:00\n---\n\n## A\n");
		await indexProtocol(deps(), id);
		expect((await read(id))?.startsAtLocal?.toString()).toBe(
			"2027-01-07T19:00:00",
		);
	});

	it("sets has_internal and the agenda flags without putting the internal heading in the title", async () => {
		const id = await newProtocol(
			'## Open\n\n## Salaries {internal title="Personnel"}\n\nsecret\n',
		);
		await indexProtocol(deps(), id);

		expect((await read(id))?.hasInternal).toBe(true);
		const rows = await agenda(id);
		expect(rows[1]).toMatchObject({
			internal: true,
			title: "Personnel",
			internalTitle: "Salaries",
			anchor: "internal-1",
		});
		expect(rows[0]).toMatchObject({ internal: false, internalTitle: null });
	});

	it("answers missing for a protocol that does not exist", async () => {
		expect(
			await indexProtocol(deps(), "00000000-0000-7000-8000-000000000000"),
		).toEqual({ status: "missing" });
	});

	it("is idempotent: a second run changes nothing and assigns nothing", async () => {
		const id = await newProtocol("## A\n\n- [ ] Send minutes\n");
		await indexProtocol(deps({ registry: () => registry }), id);
		const first = await read(id);
		const afterCommit = vi.fn();
		const again = await indexProtocol(
			deps({ registry: () => registry, afterCommit }),
			id,
		);
		expect(again).toMatchObject({ idsAssigned: 0 });
		expect((await read(id))?.indexedUpToId).toBe(first?.indexedUpToId);
		expect(afterCommit).not.toHaveBeenCalled();
	});
});

describe("assigning IDs", () => {
	it("writes the ID as a system edit through the collaboration path", async () => {
		const id = await newProtocol("## A\n\n- [ ] Send minutes\n");
		enqueued.length = 0;

		const afterCommit = vi.fn();
		const result = await indexProtocol(
			deps({ registry: () => registry, afterCommit }),
			id,
		);

		expect(result).toMatchObject({ idsAssigned: 1 });
		// The ID edit is in the log, so this instance's open rooms are told about it after the commit.
		expect(afterCommit).toHaveBeenCalledExactlyOnceWith(id);
		expect(await currentSource(db, id)).toMatch(
			/- \[ \] Send minutes \{#T-\d+\}/,
		);
		const updates = await db.query.documentUpdate.findMany({
			where: { protocolId: id },
			orderBy: { id: "desc" },
			limit: 1,
		});
		expect(updates[0]?.actorKind).toBe("system");
		// The edit queues another index run through the same append as every edit.
		expect(enqueued.some((job) => job.name === INDEX_JOB)).toBe(true);
		expect((await read(id))?.indexedUpToId).toBe(updates[0]?.id);
	});

	it("never assigns twice when two instances index the same protocol at once", async () => {
		const id = await newProtocol("## A\n\n- [ ] One\n- [ ] Two\n");
		const other = connect(dbConnectionOptions(config.db), 4);
		try {
			const second = deps({ database: other.db, registry: () => registry });
			const results = await Promise.all([
				indexProtocol(deps({ registry: () => registry }), id),
				indexProtocol(second, id),
			]);
			const assigned = results.map((r) =>
				r.status === "indexed" ? r.idsAssigned : -1,
			);
			expect(assigned.sort()).toEqual([0, 2]);
			const text = await currentSource(db, id);
			expect(text.match(/\{#T-\d+\}/g)).toHaveLength(2);
		} finally {
			await other.close();
		}
	});
});

describe("plugin projections", () => {
	it("hands the handlers no node that the nesting rules forbid", async () => {
		const id = await newProtocol(
			"- [ ] Visible {#T-900}\n\n```note\n- [ ] Hidden {#T-901}\n```\n",
		);
		seen.length = 0;

		await indexProtocol(deps({ registry: () => registry }), id);

		expect(seen).toHaveLength(1);
		expect(seen[0]).toContain("Visible");
	});

	it("gives the handlers the tree with the plugins' transforms, and stores the text's own agenda", async () => {
		const titles: unknown[] = [];
		const transforming = createSyntaxRegistry([
			{
				pluginId: "test:titles",
				contribution: {
					transforms: [
						(tree, ctx) => {
							tree.children[0]!.children = [
								{ type: "text", access: "public", value: ctx.timeZone },
							];
						},
					],
					index: async (tree) => {
						titles.push(tree.children[0]!.children![0]!.value);
					},
				},
			},
		]);
		const id = await newProtocol("## A\n");

		await indexProtocol(deps({ registry: () => transforming }), id);

		expect(titles).toEqual(["Europe/Berlin"]);
		expect(await agenda(id)).toMatchObject([{ title: "A" }]);
	});

	it("skips the handlers of compile-activated namespaces in a live run", async () => {
		const calls: string[] = [];
		const compiled = createSyntaxRegistry([
			{
				pluginId: "test:motions",
				contribution: {
					lang: "motion",
					bare: "yaml",
					body: "markdown",
					schema: v.looseObject({}),
					identity: {
						namespace: "M",
						activation: "compile",
						assign: async () => "M-1",
					},
					index: async () => {
						calls.push("motion");
					},
				},
			},
			{
				pluginId: "test:live",
				contribution: {
					lang: "live",
					bare: "yaml",
					body: "markdown",
					schema: v.looseObject({}),
					index: async (_tree, ctx) => {
						calls.push(`live:${ctx.mode}:${ctx.timeZone}`);
					},
				},
			},
		]);
		const id = await newProtocol("## A\n");

		await indexProtocol(deps({ registry: () => compiled }), id);

		expect(calls).toEqual(["live:live:Europe/Berlin"]);
	});
});

describe("stale protocols and the jobs", () => {
	it("lists the protocols whose text moved past their watermark, and none once indexed", async () => {
		const id = await newProtocol("## A\n");
		expect(await staleProtocols(db)).toContain(id);

		await indexProtocol(deps(), id);
		expect(await staleProtocols(db)).not.toContain(id);

		await type_(id, "## B\n");
		expect(await staleProtocols(db)).toContain(id);
		expect(await staleProtocols(db, 1)).toHaveLength(1);
	});

	it("a compacted log is not stale", async () => {
		const id = await newProtocol("## A\n");
		await indexProtocol(deps(), id);
		const [compact] = collabJobs({ database: db });
		await compact!.handler({ protocolId: id }, {} as never);
		expect(await staleProtocols(db)).not.toContain(id);
	});

	it("the index job indexes its protocol and the reindex job queues the stale ones", async () => {
		const id = await newProtocol("## A\n");
		const queued: { name: string; data: object; options?: object }[] = [];
		const definitions = await indexerJobs(deps(), () => ({
			enqueue: async (name, data, options) => {
				queued.push({ name, data, options });
				return null;
			},
		}));
		const index = definitions.find((job) => job.name === INDEX_JOB)!;
		const reindex = definitions.find((job) => job.name === REINDEX_JOB)!;

		expect(index.keyed).toBe(true);
		expect(reindex.schedule?.cron).toBe("*/10 * * * *");
		await reindex.handler({}, {} as never);
		expect(queued).toContainEqual({
			name: INDEX_JOB,
			data: { protocolId: id },
			options: { singletonKey: id },
		});

		await index.handler({ protocolId: id }, {} as never);
		expect((await read(id))?.indexedUpToId).toBeGreaterThan(0);
	});
});

describe("a draft's save", () => {
	/** A person's edit of the whole text, as an editor's connection writes it. */
	async function typeAsUser(
		protocolId: string,
		text: string,
		userId: string,
	): Promise<void> {
		const { doc } = await store.load(protocolId);
		const before = Y.encodeStateVector(doc);
		const source = doc.get(SOURCE_TEXT) as Y.Node;
		source.delete(0, source.length);
		source.insert(0, text);
		await store.append(protocolId, Y.encodeStateAsUpdate(doc, before), {
			kind: "user",
			userId,
		});
	}

	it("emits document.draft-saved once per indexing that follows a person's edit, and not for system edits", async () => {
		// raw-sql: a person who saves a draft, and the draft's status (the drafted timestamp is set with it).
		const [person] = await database.sql`
			INSERT INTO "user" (name, email, locale) VALUES ('Saver', 'saver@example.test', 'en')
			RETURNING id`;
		const id = await newProtocol("## One\n");
		await database.sql`
			UPDATE protocol SET status = 'draft', drafted_at = now() WHERE id = ${id}`;
		await indexProtocol(deps(), id);
		events.length = 0;

		await type_(id, "## One\n\n## Two\n");
		await indexProtocol(deps(), id);
		expect(events.map((event) => event.name)).not.toContain(
			"core:document.draft-saved",
		);

		await typeAsUser(
			id,
			"## One\n\n## Two\n\n## Three\n",
			person!.id as string,
		);
		await indexProtocol(deps(), id);
		expect(events.map((event) => event.name)).toContain(
			"core:document.draft-saved",
		);

		events.length = 0;
		await indexProtocol(deps(), id);
		expect(events.map((event) => event.name)).not.toContain(
			"core:document.draft-saved",
		);
	});
});

describe("the #tags of a protocol", () => {
	// raw-sql: reads the tag rows the indexer wrote, in name order.
	const tagsOf = async (protocolId: string) =>
		(
			await database.sql`
				SELECT tag FROM protocol_tag WHERE protocol_id = ${protocolId} ORDER BY tag`
		).map((row) => row.tag);

	it("writes the tags of the text, in internal parts too, but not those in code or inside a word", async () => {
		const id = await newProtocol(
			"---\ndate: 2026-12-24\n---\n\n## One\n\nSee #alpha and #beta-2, not word#x or `#code`.\n\n## Internal\n\n#gamma\n",
		);
		await indexProtocol(deps(), id);
		expect(await tagsOf(id)).toEqual(["alpha", "beta-2", "gamma"]);
	});

	it("replaces the tags when the text changes", async () => {
		const id = await newProtocol(
			"---\ndate: 2026-12-24\n---\n\n## One\n\n#old\n",
		);
		await indexProtocol(deps(), id);
		await type_(id, "---\ndate: 2026-12-24\n---\n\n## One\n\n#new\n");
		await indexProtocol(deps(), id);
		expect(await tagsOf(id)).toEqual(["new"]);
	});
});

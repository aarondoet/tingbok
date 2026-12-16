import * as Y from "@y/y";
import { isHttpError } from "@sveltejs/kit";
import { buildRegistry } from "@tingbok/plugin-sdk/runtime";
import * as v from "valibot";
import { afterAll, describe, expect, it } from "vitest";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { createSyntaxRegistry } from "../../syntax/registry.ts";
import { dbConnectionOptions } from "../config.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { createCollabStore } from "../collab/store.ts";
import { connect } from "../db/client.ts";
import { corePermissions } from "../permissions/core.ts";
import { createPolicy } from "../permissions/policy.ts";
import { loadTypeAccess } from "../permissions/type-access.ts";
import { blockWriter, editBlocksIn } from "./block-write.ts";
import { SOURCE_TEXT, readDocument } from "./document.ts";
import type { ProtocolAccessDeps } from "./access.ts";

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
const { db, close } = connect(dbConnectionOptions(config.db), 4);
afterAll(close);
await migrateDatabase(config.db);

// raw-sql: a meeting type with its access lists, written as an admin would.
const [board] = await database.sql`
	INSERT INTO meeting_type (name, short_name, anonymous_read) VALUES ('Board', 'BM', true) RETURNING id`;
const boardId = board!.id as string;
await database.sql`
	INSERT INTO meeting_type_access (type_id, level, group_name) VALUES
		(${boardId}, 'public', 'member'),
		(${boardId}, 'editorial', 'recorder')`;

// raw-sql: the users the cases act as; the write records them as the document's authors.
const [recorder, member] = await database.sql`
	INSERT INTO "user" (name, email, locale) VALUES
		('Recorder', 'recorder@example.test', 'en'),
		('Member', 'member@example.test', 'en')
	RETURNING id`.then((rows) => rows.map((row) => row.id as string));
const noop = async () => {};
const store = createCollabStore({
	database: db,
	bus: { publish: noop } as never,
	jobs: { enqueue: noop } as never,
	recordAttribution: noop,
});

const GROUPS: Record<string, string[]> = {
	[recorder!]: ["member", "recorder"],
	[member!]: ["member"],
};
const policy = createPolicy({
	registry: buildRegistry([corePermissions]),
	types: await loadTypeAccess(db),
	adminGroup: "admin",
});
const readDeps: ProtocolAccessDeps = {
	database: db,
	loadPolicy: async () => policy,
	groups: {
		current: async (userId) => {
			const groups = GROUPS[userId];
			if (groups === undefined) throw new Error(`no user ${userId}`);
			return { kind: "groups", groups: new Set(groups) };
		},
	},
};

// A plugin's block type: its canonical name, a front matter with a range, and a Markdown body.
const LISTS = "test:lists";
const registry = createSyntaxRegistry([
	{
		pluginId: LISTS,
		contribution: {
			lang: "upcoming",
			bare: "yaml",
			body: "markdown",
			schema: v.object({ range: v.optional(v.string()) }),
		},
	},
]);
const writeDeps = {
	...readDeps,
	pluginId: LISTS,
	registry: () => registry,
	appendIn: store.appendIn,
	afterCommit: () => {},
};

let counter = 0;
async function newProtocol(status = "planned"): Promise<string> {
	counter += 1;
	// raw-sql: a protocol row, then the status the case needs with its timestamps and frozen copies.
	const [row] = await database.sql`
		INSERT INTO protocol (slug, type_id) VALUES (${`bm-2026-12-${String(counter).padStart(2, "0")}`}, ${boardId}) RETURNING id`;
	const id = row!.id as string;
	await database.sql`
		UPDATE protocol SET
			status = ${status},
			drafted_at = CASE WHEN ${status} = 'planned' THEN NULL ELSE now() END,
			published_at = CASE WHEN ${status} = 'published' THEN now() END,
			published_markdown = CASE WHEN ${status} = 'published' THEN '# Full' END,
			published_markdown_public = CASE WHEN ${status} = 'published' THEN '# Public' END
		WHERE id = ${id}`;
	return id;
}

/** Writes `text` as the protocol's source, a system edit. */
async function writeSource(protocolId: string, text: string): Promise<void> {
	const doc = new Y.Doc();
	doc.get(SOURCE_TEXT).insert(0, text);
	await store.append(protocolId, Y.encodeStateAsUpdate(doc), {
		kind: "system",
	});
}

/** The current source text of a protocol, as the editors read it. */
async function sourceOf(protocolId: string): Promise<string> {
	return db.transaction(async (tx) => {
		const { doc } = await readDocument(tx, protocolId);
		return doc.get(SOURCE_TEXT).toString() as string;
	});
}

/** Whether the promise ends with the given HTTP status. */
async function ends(
	promise: Promise<unknown>,
	status: number,
): Promise<boolean> {
	return promise.then(
		() => false,
		(error: unknown) => isHttpError(error, status),
	);
}

describe("editing the blocks of a plugin's type", () => {
	it("runs writes of one protocol one after another, so a line two of them would add stands once", async () => {
		const id = await newProtocol();
		await writeSource(id, "```upcoming\nrange: P30D\n```\n");
		const add = () =>
			editBlocksIn(
				writeDeps,
				id,
				"upcoming",
				({ data }) =>
					data.captured === undefined
						? { data: { ...data, captured: "now" } }
						: undefined,
				{ kind: "system" },
			);
		const results = await Promise.all([add(), add(), add()]);
		expect(results.filter((result) => result.changed)).toHaveLength(1);
		expect((await sourceOf(id)).match(/captured: now/g)).toHaveLength(1);
	});

	it("writes the front matter and the body of each public block of the type, and keeps the rest of the text", async () => {
		const id = await newProtocol();
		await writeSource(
			id,
			"## Agenda\n\n```upcoming\nrange: P30D\n```\n\nText after the block.\n",
		);
		const seen: string[] = [];
		const result = await editBlocksIn(
			writeDeps,
			id,
			"upcoming",
			(block) => {
				seen.push(block.body);
				expect(block.data).toEqual({ range: "P30D" });
				return {
					data: { range: "P30D", captured: "2026-12-16T10:00:00Z" },
					body: "- 2026-12-12 18:00 Standup (Calendar)",
				};
			},
			{ kind: "system" },
		);
		expect(result).toEqual({ changed: true });
		expect(seen).toEqual([""]);
		const text = await sourceOf(id);
		expect(text).toContain("## Agenda");
		expect(text).toContain("range: P30D");
		expect(text).toContain("captured: 2026-12-16T10:00:00Z");
		expect(text).toContain("- 2026-12-12 18:00 Standup (Calendar)");
		expect(text).toContain("Text after the block.");
	});

	it("keeps a field the change leaves out, and writes nothing when the change returns what is there", async () => {
		const id = await newProtocol();
		await writeSource(id, "```upcoming\nrange: P7D\n```\n\n- an old line\n");
		const before = await sourceOf(id);
		expect(
			await editBlocksIn(writeDeps, id, "upcoming", () => ({ body: "" }), {
				kind: "system",
			}),
		).toEqual({ changed: false });
		expect(
			await editBlocksIn(
				writeDeps,
				id,
				"upcoming",
				(block) => ({ data: block.data, body: block.body }),
				{ kind: "system" },
			),
		).toEqual({ changed: false });
		expect(await sourceOf(id)).toBe(before);
		expect(
			await editBlocksIn(
				writeDeps,
				id,
				"upcoming",
				() => ({ data: { range: "P1D" } }),
				{ kind: "system" },
			),
		).toEqual({ changed: true });
		expect(await sourceOf(id)).toContain("range: P1D");
	});

	it("never passes a block of another plugin, nor a block in an internal part", async () => {
		const id = await newProtocol();
		await writeSource(
			id,
			"## Secret {internal}\n\n```upcoming\nrange: P1D\n```\n\n## Open\n\n```upcoming\nrange: P7D\n```\n",
		);
		const passed: string[] = [];
		await editBlocksIn(
			writeDeps,
			id,
			"upcoming",
			(block) => {
				passed.push(String(block.data.range));
				return undefined;
			},
			{ kind: "system" },
		);
		expect(passed).toEqual(["P7D"]);
		const other = { ...writeDeps, pluginId: "test:other" };
		const offered: string[] = [];
		await editBlocksIn(
			other,
			id,
			"upcoming",
			() => {
				offered.push("called");
				return undefined;
			},
			{ kind: "system" },
		);
		expect(offered).toEqual([]);
	});

	it("adds the front matter of a block that has none, removes a key the change drops, and leaves a block with broken front matter alone", async () => {
		const id = await newProtocol("draft");
		await writeSource(
			id,
			"```upcoming\n```\n\n```upcoming\nrange: P30D\ncaptured: old\nmax: 3\n```\n\n```upcoming\nrange: [\n```\n",
		);
		const seen: number[] = [];
		const result = await editBlocksIn(
			writeDeps,
			id,
			"upcoming",
			(block) => {
				seen.push(Object.keys(block.data).length);
				if (block.data["range"] === undefined)
					return { data: { range: "P2D" } };
				return { data: { range: "P30D", max: 3 } };
			},
			{ kind: "system" },
		);
		expect(result).toEqual({ changed: true });
		// The block with broken front matter is not passed to the change at all.
		expect(seen).toEqual([0, 3]);
		const text = await sourceOf(id);
		expect(text).toContain("range: P2D");
		expect(text).not.toContain("captured: old");
		expect(text).toContain("range: [");
	});

	it("binds the plugin, its registry and the append, so a bound write makes the same edit", async () => {
		const id = await newProtocol("draft");
		await writeSource(id, "```upcoming\nrange: P30D\n```\n");
		const write = blockWriter(
			readDeps,
			LISTS,
			() => registry,
			store.appendIn,
			() => {},
		);
		expect(
			await write(id, "upcoming", () => ({ body: "bound" }), {
				kind: "system",
			}),
		).toEqual({ changed: true });
		expect(await sourceOf(id)).toContain("bound");
	});

	it("checks a user's permission with their groups, and refuses a frozen protocol and tokens", async () => {
		const id = await newProtocol();
		await writeSource(id, "```upcoming\nrange: P7D\n```\n");
		const change = () => ({ data: { range: "P2D" } });
		expect(
			await ends(
				editBlocksIn(writeDeps, id, "upcoming", change, {
					kind: "user",
					id: member!,
				}),
				403,
			),
		).toBe(true);
		expect(
			await ends(
				editBlocksIn(writeDeps, id, "upcoming", change, {
					kind: "token",
					id: "k",
				}),
				403,
			),
		).toBe(true);
		const published = await newProtocol("published");
		expect(
			await ends(
				editBlocksIn(writeDeps, published, "upcoming", change, {
					kind: "system",
				}),
				409,
			),
		).toBe(true);
		expect(
			await editBlocksIn(writeDeps, id, "upcoming", change, {
				kind: "user",
				id: recorder!,
			}),
		).toEqual({ changed: true });
	});
});

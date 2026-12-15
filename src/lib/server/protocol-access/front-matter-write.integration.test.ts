import * as Y from "@y/y";
import { isHttpError } from "@sveltejs/kit";
import { buildRegistry } from "@tingbok/plugin-sdk/runtime";
import { afterAll, describe, expect, it, vi } from "vitest";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { createSyntaxRegistry } from "../../syntax/registry.ts";
import { parse } from "../../syntax/parse.ts";
import { indexableTree } from "../indexer/project.ts";
import { dbConnectionOptions } from "../config.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { createCollabStore } from "../collab/store.ts";
import { connect } from "../db/client.ts";
import { corePermissions } from "../permissions/core.ts";
import { createPolicy } from "../permissions/policy.ts";
import { loadTypeAccess } from "../permissions/type-access.ts";
import { editFrontMatter, frontMatterWriter } from "./front-matter-write.ts";
import { SOURCE_TEXT } from "./document.ts";
import type { ProtocolAccessDeps } from "./access.ts";
import { readDocument } from "./document.ts";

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
		(${boardId}, 'internal', 'board'),
		(${boardId}, 'editorial', 'recorder')`;

// raw-sql: the three users the cases act as; the write records them as the document's authors.
const [recorder, member, gone] = await database.sql`
	INSERT INTO "user" (name, email, locale) VALUES
		('Recorder', 'recorder@example.test', 'en'),
		('Member', 'member@example.test', 'en'),
		('Gone', 'gone@example.test', 'en')
	RETURNING id`.then((rows) => rows.map((row) => row.id as string));
const noop = async () => {};
const store = createCollabStore({
	database: db,
	bus: { publish: noop } as never,
	jobs: { enqueue: noop } as never,
	recordAttribution: noop,
});

const GROUPS: Record<string, string[] | "ended"> = {
	[recorder!]: ["member", "recorder"],
	[member!]: ["member"],
	[gone!]: "ended",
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
			if (groups === "ended") return { kind: "ended", reason: "rejected" };
			return { kind: "groups", groups: new Set(groups) };
		},
	},
};
const registry = createSyntaxRegistry([]);
const writeDeps = {
	...readDeps,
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

const LIST = (value: unknown) => (value === undefined ? ["anna"] : value);

describe("editing a front-matter key", () => {
	it("writes the new value into the leading front matter and keeps the rest of the text", async () => {
		const id = await newProtocol();
		await writeSource(id, `---\ntitle: Board\n---\n\n## Opening\n\nWelcome.\n`);
		const result = await editFrontMatter(
			writeDeps,
			id,
			"attendees",
			(current) => [...((current ?? []) as string[]), "ben"],
			{ kind: "system" },
		);
		expect(result).toEqual({ changed: true });
		const text = await sourceOf(id);
		expect(text).toContain("title: Board");
		expect(text).toContain("attendees:");
		expect(text).toContain("- ben");
		expect(text).toContain("## Opening\n\nWelcome.");
	});

	it("creates a front matter for a protocol that has none", async () => {
		const id = await newProtocol();
		await writeSource(id, "## Opening\n\nWelcome.\n");
		expect(
			await editFrontMatter(writeDeps, id, "attendees", () => ["anna"], {
				kind: "system",
			}),
		).toEqual({ changed: true });
		expect(await sourceOf(id)).toMatch(/^---\nattendees:\n {2}- anna\n---/);
	});

	it("writes nothing for an unchanged value, and nothing when removing an absent key", async () => {
		const id = await newProtocol();
		await writeSource(id, "---\nattendees:\n  - anna\n---\n\nText.\n");
		const before = await sourceOf(id);
		expect(
			await editFrontMatter(writeDeps, id, "attendees", LIST, {
				kind: "system",
			}),
		).toEqual({ changed: false });
		expect(
			await editFrontMatter(writeDeps, id, "missing", () => undefined, {
				kind: "system",
			}),
		).toEqual({ changed: false });
		expect(await sourceOf(id)).toBe(before);
	});

	it("checks a user's permission with their groups, and refuses a frozen protocol", async () => {
		const id = await newProtocol();
		await writeSource(id, "---\nattendees: []\n---\n\nText.\n");
		expect(
			await ends(
				editFrontMatter(writeDeps, id, "attendees", () => ["x"], {
					kind: "user",
					id: member!,
				}),
				403,
			),
		).toBe(true);
		expect(
			await ends(
				editFrontMatter(writeDeps, id, "attendees", () => ["x"], {
					kind: "user",
					id: gone!,
				}),
				403,
			),
		).toBe(true);
		expect(
			await editFrontMatter(writeDeps, id, "attendees", () => ["x"], {
				kind: "user",
				id: recorder!,
			}),
		).toEqual({ changed: true });

		const published = await newProtocol("published");
		await writeSource(published, "---\nattendees: []\n---\n");
		expect(
			await ends(
				editFrontMatter(writeDeps, published, "attendees", () => ["x"], {
					kind: "user",
					id: recorder!,
				}),
				409,
			),
		).toBe(true);
	});

	it("refuses a token, an anonymous caller and a user without an id, and writes nothing", async () => {
		const id = await newProtocol();
		await writeSource(id, "---\nattendees: []\n---\n\nText.\n");
		const before = await sourceOf(id);
		const change = () => ["x"];
		expect(
			await ends(
				editFrontMatter(writeDeps, id, "attendees", change, {
					kind: "token",
					id: "t1",
				}),
				403,
			),
		).toBe(true);
		expect(
			await ends(
				editFrontMatter(writeDeps, id, "attendees", change, {
					kind: "anonymous",
				}),
				401,
			),
		).toBe(true);
		expect(
			await ends(
				editFrontMatter(writeDeps, id, "attendees", change, { kind: "user" }),
				403,
			),
		).toBe(true);
		expect(await sourceOf(id)).toBe(before);
	});

	it("refuses an unknown protocol", async () => {
		expect(
			await ends(
				editFrontMatter(
					writeDeps,
					"00000000-0000-4000-8000-000000000000",
					"attendees",
					() => [],
					{
						kind: "system",
					},
				),
				404,
			),
		).toBe(true);
	});

	it("writes nothing into a malformed front matter, and reads an empty one as having no key", async () => {
		const malformed = await newProtocol();
		await writeSource(malformed, "---\nattendees: [anna\n---\n\nText.\n");
		const before = await sourceOf(malformed);
		expect(
			await editFrontMatter(writeDeps, malformed, "attendees", () => ["x"], {
				kind: "system",
			}),
		).toEqual({ changed: false });
		expect(await sourceOf(malformed)).toBe(before);

		const empty = await newProtocol();
		await writeSource(empty, "---\n---\n\nText.\n");
		expect(
			await editFrontMatter(writeDeps, empty, "attendees", () => ["x"], {
				kind: "system",
			}),
		).toEqual({ changed: true });
		expect(await sourceOf(empty)).toContain("attendees:");
	});

	it("keeps the document parseable after the write", async () => {
		const id = await newProtocol();
		await writeSource(id, "---\nattendees: [anna]\n---\n\nText.\n");
		await editFrontMatter(
			writeDeps,
			id,
			"attendees",
			() => ["anna", { guest: "Max", id: "P-3" }],
			{
				kind: "user",
				id: recorder!,
			},
		);
		const tree = parse(await sourceOf(id), registry.parseOptions);
		expect(indexableTree(tree, registry).children[0]).toMatchObject({
			type: "yaml",
		});
		expect(await sourceOf(id)).toContain("- anna");
		expect(await sourceOf(id)).toContain("guest: Max");
	});
});

describe("frontMatterWriter", () => {
	it("is the plugin's write with this instance's registry, collaboration append and room refresh", async () => {
		const id = await newProtocol();
		await writeSource(id, "## Opening\n\nWelcome.\n");
		const afterCommit = vi.fn();
		const write = frontMatterWriter(
			readDeps,
			() => registry,
			store.appendIn,
			afterCommit,
		);
		expect(
			await write(id, "attendees", () => ["anna"], { kind: "system" }),
		).toEqual({ changed: true });
		expect(await sourceOf(id)).toMatch(/^---\nattendees:\n {2}- anna\n---/);
		expect(afterCommit).toHaveBeenCalledTimes(1);
		expect(afterCommit).toHaveBeenCalledWith(id);
	});
});

describe("refreshing this instance's open rooms", () => {
	it("is told about a committed change, and not about an unchanged value", async () => {
		const id = await newProtocol();
		await writeSource(id, "## Opening\n\nWelcome.\n");
		const afterCommit = vi.fn();
		const deps = { ...writeDeps, afterCommit };
		await editFrontMatter(deps, id, "attendees", () => ["anna"], {
			kind: "system",
		});
		expect(afterCommit).toHaveBeenCalledTimes(1);
		expect(afterCommit).toHaveBeenLastCalledWith(id);
		await editFrontMatter(deps, id, "attendees", () => ["anna"], {
			kind: "system",
		});
		expect(afterCommit).toHaveBeenCalledTimes(1);
	});

	it("is not told about a refused write", async () => {
		const id = await newProtocol("published");
		const afterCommit = vi.fn();
		await expect(
			editFrontMatter(
				{ ...writeDeps, afterCommit },
				id,
				"attendees",
				() => ["anna"],
				{ kind: "system" },
			),
		).rejects.toThrow();
		expect(afterCommit).not.toHaveBeenCalled();
	});
});

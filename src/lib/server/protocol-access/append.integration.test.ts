import * as Y from "@y/y";
import { isHttpError } from "@sveltejs/kit";
import { buildRegistry } from "@tingbok/plugin-sdk/runtime";
import { afterAll, describe, expect, it } from "vitest";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../config.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { connect } from "../db/client.ts";
import { recordAttribution } from "../collab/attribution.ts";
import { AgendaLocked, createCollabStore } from "../collab/store.ts";
import { corePermissions } from "../permissions/core.ts";
import { createPolicy } from "../permissions/policy.ts";
import { loadTypeAccess } from "../permissions/type-access.ts";
import type { Actor } from "../permissions/types.ts";
import { createSyntaxRegistry } from "../../syntax/registry.ts";
import { type ProtocolAccessDeps, attributionOf } from "./access.ts";
import {
	APPEND_MAX_LENGTH,
	appendToAgendaItem,
	itemAppender,
} from "./append.ts";
import { readDocument, SOURCE_TEXT } from "./document.ts";

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
const { db, close } = connect(dbConnectionOptions(config.db), 4);
afterAll(close);
await migrateDatabase(config.db);

// raw-sql: a meeting type whose internal parts only the board reads.
const [board] = await database.sql`
	INSERT INTO meeting_type (name, short_name, anonymous_read) VALUES ('Board', 'BM', true) RETURNING id`;
const boardId = board!.id as string;
await database.sql`
	INSERT INTO meeting_type_access (type_id, level, group_name) VALUES
		(${boardId}, 'public', 'member'),
		(${boardId}, 'internal', 'board')`;

// raw-sql: two system API keys: one may edit, one may only read; the writes name them as authors.
const [writer, reader] = await database.sql`
	INSERT INTO api_key (name, start, key_hash, scopes) VALUES
		('Writer', 'tbk_w', 'hash-writer', ARRAY['core:protocol.edit']::text[]),
		('Reader', 'tbk_r', 'hash-reader', ARRAY['core:protocol.read']::text[])
	RETURNING id`.then((rows) => rows.map((row) => row.id as string));
// raw-sql: a board member, who may read the internal parts and so the authors of the text.
const [member] = await database.sql`
	INSERT INTO "user" (name, email, locale) VALUES ('Board member', 'board@example.test', 'en')
	RETURNING id`.then((rows) => rows.map((row) => row.id as string));

const noop = async () => {};
const store = createCollabStore({
	database: db,
	bus: { publish: noop } as never,
	jobs: { enqueue: noop } as never,
	recordAttribution,
});

const policy = createPolicy({
	registry: buildRegistry([corePermissions]),
	types: await loadTypeAccess(db),
	adminGroup: "admin",
});
const readDeps: ProtocolAccessDeps = {
	database: db,
	loadPolicy: async () => policy,
	groups: {
		current: async () => ({ kind: "groups", groups: new Set(["board"]) }),
	},
};
const registry = createSyntaxRegistry([]);
const deps = {
	database: db,
	loadPolicy: async () => policy,
	registry: () => registry,
	appendIn: store.appendIn,
	afterCommit: () => {},
};

const editor: Actor = {
	kind: "token",
	id: writer!,
	scopes: new Set(["core:protocol.edit"]),
};
const readOnly: Actor = {
	kind: "token",
	id: reader!,
	scopes: new Set(["core:protocol.read"]),
};
const unscoped: Actor = {
	kind: "token",
	id: reader!,
	scopes: new Set(["core:meeting-type.read"]),
};
const boardMember: Actor = {
	kind: "user",
	id: member!,
	groups: new Set(["board"]),
};

let counter = 0;
/** A protocol of the board type, with `text` as its source, in the given status. */
async function newProtocol(
	text: string,
	status: "draft" | "published" = "draft",
): Promise<string> {
	counter += 1;
	// raw-sql: a protocol row; a published one gets its frozen copies, as publishing writes them.
	const [row] = await database.sql`
		INSERT INTO protocol (slug, type_id, status, drafted_at, published_at, published_markdown, published_markdown_public)
		VALUES (${`bm-2026-12-${String(counter).padStart(2, "0")}`}, ${boardId}, ${status}, now(),
			${status === "published" ? "2026-12-01T10:00:00Z" : null},
			${status === "published" ? text : null},
			${status === "published" ? text : null})
		RETURNING id`;
	const id = row!.id as string;
	const doc = new Y.Doc();
	doc.get(SOURCE_TEXT).insert(0, text);
	await store.append(id, Y.encodeStateAsUpdate(doc), { kind: "system" });
	return id;
}

/** The current source text of a protocol, as the editors read it. */
async function sourceOf(protocolId: string): Promise<string> {
	return db.transaction(async (tx) => {
		const { doc } = await readDocument(tx, protocolId);
		return doc.get(SOURCE_TEXT).toString() as string;
	});
}

/** The error code of a failed append, or undefined when it succeeded. */
async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
	return promise.then(
		() => undefined,
		(error: unknown) => {
			if (!isHttpError(error)) throw error;
			return (error.body as { code: string }).code;
		},
	);
}

const TWO_ITEMS = "## One\n\nAlpha.\n\n## Two\n\nBeta.\n";

describe("appending text to an agenda item", () => {
	it("adds the text at the end of the item, before the next item, as a paragraph", async () => {
		const id = await newProtocol(TWO_ITEMS);
		await appendToAgendaItem(deps, {
			protocolId: id,
			anchor: "one",
			markdown: "\n\nAdded.\n",
			actor: editor,
		});
		expect(await sourceOf(id)).toBe(
			"## One\n\nAlpha.\n\nAdded.\n\n## Two\n\nBeta.\n",
		);
	});

	it("adds the text after the last item, ending the text with a newline", async () => {
		const id = await newProtocol(TWO_ITEMS);
		await appendToAgendaItem(deps, {
			protocolId: id,
			anchor: "two",
			markdown: "Gamma.",
			actor: editor,
		});
		expect(await sourceOf(id)).toBe(
			"## One\n\nAlpha.\n\n## Two\n\nBeta.\n\nGamma.\n",
		);
	});

	it("keeps a single newline at the end of an item as a blank line before the new text", async () => {
		const id = await newProtocol("## One\n\nAlpha.\n## Two\n\nBeta.\n");
		await appendToAgendaItem(deps, {
			protocolId: id,
			anchor: "one",
			markdown: "New.",
			actor: editor,
		});
		expect(await sourceOf(id)).toBe(
			"## One\n\nAlpha.\n\nNew.\n\n## Two\n\nBeta.\n",
		);
	});

	it("adds the text to an empty item as its first paragraph", async () => {
		const id = await newProtocol("## One\n## Two\n\nBeta.\n");
		await appendToAgendaItem(deps, {
			protocolId: id,
			anchor: "one",
			markdown: "New.",
			actor: editor,
		});
		expect(await sourceOf(id)).toBe("## One\n\nNew.\n\n## Two\n\nBeta.\n");
	});

	it("separates the new text from the last item's text that has no final newline", async () => {
		const id = await newProtocol("## One\n\nAlpha.");
		await appendToAgendaItem(deps, {
			protocolId: id,
			anchor: "one",
			markdown: "New.",
			actor: editor,
		});
		expect(await sourceOf(id)).toBe("## One\n\nAlpha.\n\nNew.\n");
	});

	it("finds an item whose title repeats another's by its own anchor", async () => {
		const id = await newProtocol("## Same\n\nFirst.\n\n## Same\n\nSecond.\n");
		await appendToAgendaItem(deps, {
			protocolId: id,
			anchor: "same-2",
			markdown: "Third.",
			actor: editor,
		});
		expect(await sourceOf(id)).toBe(
			"## Same\n\nFirst.\n\n## Same\n\nSecond.\n\nThird.\n",
		);
	});

	it("adds to an internal item through its anchor, and the text stays internal", async () => {
		const id = await newProtocol(
			'## Salary {internal title="Personnel"}\n\nSecret.\n\n## Open\n\nPublic.\n',
		);
		const result = await appendToAgendaItem(deps, {
			protocolId: id,
			anchor: "internal-1",
			markdown: "More secret.",
			actor: editor,
		});
		expect(result).toEqual({ anchor: "internal-1" });
		expect(await sourceOf(id)).toBe(
			'## Salary {internal title="Personnel"}\n\nSecret.\n\nMore secret.\n\n## Open\n\nPublic.\n',
		);
	});

	it("drops the leading blank lines of the text", async () => {
		const id = await newProtocol("## One\n\nAlpha.\n");
		await appendToAgendaItem(deps, {
			protocolId: id,
			anchor: "one",
			markdown: "\n\n\nNew.",
			actor: editor,
		});
		expect(await sourceOf(id)).toBe("## One\n\nAlpha.\n\nNew.\n");
	});

	it("keeps the appends of concurrent writers, none lost", async () => {
		const id = await newProtocol(TWO_ITEMS);
		await Promise.all([
			appendToAgendaItem(deps, {
				protocolId: id,
				anchor: "one",
				markdown: "Left.",
				actor: editor,
			}),
			appendToAgendaItem(deps, {
				protocolId: id,
				anchor: "one",
				markdown: "Right.",
				actor: editor,
			}),
		]);
		const text = await sourceOf(id);
		expect(text).toContain("Left.");
		expect(text).toContain("Right.");
		expect(text.indexOf("## Two")).toBeGreaterThan(text.indexOf("Right."));
	});

	it("records the update with the key as its author, and blame names the key", async () => {
		const id = await newProtocol(TWO_ITEMS);
		await appendToAgendaItem(deps, {
			protocolId: id,
			anchor: "one",
			markdown: "Attributed.",
			actor: editor,
		});
		const [row] = await database.sql`
			SELECT actor_kind, api_key_id, user_id FROM document_update
			WHERE protocol_id = ${id} ORDER BY id DESC LIMIT 1`;
		expect(row).toMatchObject({
			actor_kind: "api",
			api_key_id: writer,
			user_id: null,
		});
		const segments = await attributionOf(readDeps, id, boardMember);
		const appended = segments!.find((segment) =>
			segment.text.includes("Attributed."),
		);
		expect(appended?.author).toEqual({ kind: "api", keyId: writer });
	});

	it("refuses an anchor that names no item", async () => {
		const id = await newProtocol(TWO_ITEMS);
		expect(
			await codeOf(
				appendToAgendaItem(deps, {
					protocolId: id,
					anchor: "missing",
					markdown: "Text.",
					actor: editor,
				}),
			),
		).toBe("agenda-item-not-found");
	});

	it("refuses text that would add, remove or move an agenda item, and changes nothing", async () => {
		const id = await newProtocol(TWO_ITEMS);
		expect(
			await codeOf(
				appendToAgendaItem(deps, {
					protocolId: id,
					anchor: "one",
					markdown: "## Extra",
					actor: editor,
				}),
			),
		).toBe("append-changes-agenda");
		// An unclosed fence would swallow the next item's heading.
		expect(
			await codeOf(
				appendToAgendaItem(deps, {
					protocolId: id,
					anchor: "one",
					markdown: "```\nopen",
					actor: editor,
				}),
			),
		).toBe("append-changes-agenda");
		expect(await sourceOf(id)).toBe(TWO_ITEMS);
	});

	it("refuses empty text and text over the length limit", async () => {
		const id = await newProtocol(TWO_ITEMS);
		for (const markdown of ["", "  \n\n", "x".repeat(APPEND_MAX_LENGTH + 1)]) {
			expect(
				await codeOf(
					appendToAgendaItem(deps, {
						protocolId: id,
						anchor: "one",
						markdown,
						actor: editor,
					}),
				),
			).toBe("invalid-input");
		}
	});

	it("refuses a published protocol", async () => {
		const id = await newProtocol(TWO_ITEMS, "published");
		expect(
			await codeOf(
				appendToAgendaItem(deps, {
					protocolId: id,
					anchor: "one",
					markdown: "Text.",
					actor: editor,
				}),
			),
		).toBe("protocol-frozen");
	});

	it("tells a key that can read but not edit the protocol it is forbidden, and a key that cannot read it that it is missing", async () => {
		const id = await newProtocol(TWO_ITEMS);
		expect(
			await codeOf(
				appendToAgendaItem(deps, {
					protocolId: id,
					anchor: "one",
					markdown: "Text.",
					actor: readOnly,
				}),
			),
		).toBe("forbidden");
		expect(
			await codeOf(
				appendToAgendaItem(deps, {
					protocolId: id,
					anchor: "one",
					markdown: "Text.",
					actor: unscoped,
				}),
			),
		).toBe("protocol-not-found");
		expect(await sourceOf(id)).toBe(TWO_ITEMS);
	});

	it("refuses a protocol that does not exist", async () => {
		expect(
			await codeOf(
				appendToAgendaItem(deps, {
					protocolId: "00000000-0000-4000-8000-00000000ffff",
					anchor: "one",
					markdown: "Text.",
					actor: editor,
				}),
			),
		).toBe("protocol-not-found");
	});

	it("only writes for an API key: a user or a visitor is unauthenticated", async () => {
		const id = await newProtocol(TWO_ITEMS);
		for (const actor of [boardMember, { kind: "anonymous" } as Actor]) {
			expect(
				await codeOf(
					appendToAgendaItem(deps, {
						protocolId: id,
						anchor: "one",
						markdown: "Text.",
						actor,
					}),
				),
			).toBe("unauthenticated");
		}
	});
});

describe("the update log's API key column", () => {
	it("refuses an API update without its key, and a key on any other kind of update", async () => {
		const id = await newProtocol(TWO_ITEMS);
		const bytes = Buffer.from([0]);
		// raw-sql: a row the check constraints must refuse, as an insert written outside the store.
		await expect(
			database.sql`INSERT INTO document_update (protocol_id, update, actor_kind) VALUES (${id}, ${bytes}, 'api')`,
		).rejects.toThrow(/document_update_api_key/);
		await expect(
			database.sql`INSERT INTO document_update (protocol_id, update, actor_kind, api_key_id) VALUES (${id}, ${bytes}, 'system', ${writer})`,
		).rejects.toThrow(/document_update_api_key/);
	});
});

describe("an API update against the agenda lock", () => {
	/** The update that adds a level-2 heading at the start of the protocol, read from the current log. */
	async function outlineChange(id: string): Promise<Uint8Array> {
		const doc = new Y.Doc();
		await db.transaction(async (tx) => {
			const loaded = await readDocument(tx, id);
			Y.applyUpdate(doc, Y.encodeStateAsUpdate(loaded.doc));
		});
		const before = Y.encodeStateVector(doc);
		(doc.get(SOURCE_TEXT) as Y.Node).insert(0, "## Injected\n\n");
		return Y.encodeStateAsUpdate(doc, before);
	}

	it("keeps content edits open on a locked agenda, and refuses an outline change of an API key", async () => {
		const id = await newProtocol(TWO_ITEMS);
		// raw-sql: the agenda lock as the lock action sets it.
		await database.sql`UPDATE protocol SET agenda_locked_at = now() WHERE id = ${id}`;
		await appendToAgendaItem(deps, {
			protocolId: id,
			anchor: "one",
			markdown: "Locked, but content.",
			actor: editor,
		});
		expect(await sourceOf(id)).toContain("Locked, but content.");
		await expect(
			store.append(
				id,
				await outlineChange(id),
				{ kind: "api", keyId: writer! },
				"enforce",
			),
		).rejects.toBeInstanceOf(AgendaLocked);
	});

	it("records an override change of an API key with the key as its audit actor", async () => {
		const restructured: unknown[] = [];
		const auditing = createCollabStore({
			database: db,
			bus: { publish: noop } as never,
			jobs: { enqueue: noop } as never,
			recordAttribution,
			recordAgendaRestructured: async (_tx, change) => {
				restructured.push(change.actor);
			},
		});
		const id = await newProtocol(TWO_ITEMS);
		// raw-sql: the agenda lock as the lock action sets it.
		await database.sql`UPDATE protocol SET agenda_locked_at = now() WHERE id = ${id}`;
		await auditing.append(
			id,
			await outlineChange(id),
			{ kind: "api", keyId: writer! },
			"audit",
		);
		expect(restructured).toEqual([{ kind: "token", id: writer }]);
	});
});

describe("a plugin's append to an agenda item", () => {
	const append = itemAppender({ ...readDeps, ...deps });

	it("adds the text at the end of the item as the user's edit", async () => {
		const id = await newProtocol(TWO_ITEMS);
		// The groups of the session count, and the board's members do not edit.
		await expect(
			append({
				protocolId: id,
				anchor: "one",
				markdown: "Added.",
				actor: { kind: "user", id: member! },
			}),
		).rejects.toMatchObject({ body: { code: "forbidden" } });
		await expect(
			append({
				protocolId: id,
				anchor: "one",
				markdown: "\nAdded.\n",
				actor: { kind: "system" },
			}),
		).resolves.toEqual({ changed: true });
		expect(await sourceOf(id)).toBe(
			"## One\n\nAlpha.\n\nAdded.\n\n## Two\n\nBeta.\n",
		);
	});

	it("refuses what the API's append refuses", async () => {
		const id = await newProtocol(TWO_ITEMS);
		const published = await newProtocol(TWO_ITEMS, "published");
		const actor = { kind: "system" } as const;
		const code = (protocolId: string, anchor: string, markdown: string) =>
			codeOf(append({ protocolId, anchor, markdown, actor }));
		expect(await code(id, "one", "\n")).toBe("invalid-input");
		expect(await code(id, "one", "x".repeat(APPEND_MAX_LENGTH + 1))).toBe(
			"invalid-input",
		);
		expect(await code(id, "three", "Text.")).toBe("agenda-item-not-found");
		expect(await code(id, "one", "## Another")).toBe("append-changes-agenda");
		expect(await code(published, "one", "Text.")).toBe("protocol-frozen");
		expect(await sourceOf(id)).toBe(TWO_ITEMS);
	});
});

import * as Y from "@y/y";
import { isHttpError } from "@sveltejs/kit";
import { buildRegistry } from "@tingbok/plugin-sdk/runtime";
import { afterAll, describe, expect, it, vi } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../config.ts";
import { createCollabStore } from "../collab/store.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { corePermissions } from "../permissions/core.ts";
import { createPolicy } from "../permissions/policy.ts";
import { loadTypeAccess } from "../permissions/type-access.ts";
import type { Actor } from "../permissions/types.ts";
import {
	accessChecker,
	canEdit,
	canRead,
	attributionOf,
	canReadInternal,
	protocolReader,
	protocolRefOf,
	readProtocolText,
	sameDateProtocols,
	type ProtocolAccessDeps,
} from "./access.ts";
import { compactDocument, saveVersion } from "./document.ts";

useLocale("en");
import { createSyntaxRegistry } from "../../syntax/registry.ts";
import { parse } from "../../syntax/parse.ts";
import { indexableTree } from "../indexer/project.ts";

const parseRegistry = createSyntaxRegistry([]);
/** The front-matter write is not used by these reads. */
const notWired = async () => {
	throw new Error("the front-matter write is not wired in this test");
};

/** The planned-protocol operations, for readers that never reach them. */
const notPlanned = {
	create: () => Promise.reject(new Error("not wired")),
	remove: () => Promise.reject(new Error("not wired")),
};
/** The tree a plugin reads, parsed with the core registry (no plugin contributes syntax here). */
const parseFor = (text: string) =>
	indexableTree(parse(text, parseRegistry.parseOptions), parseRegistry);

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 4);
afterAll(close);

// raw-sql: meeting types with their access lists, written as an admin would.
const [board, closed] = await database.sql`
	INSERT INTO meeting_type (name, short_name, anonymous_read) VALUES
		('Board', 'BM', true), ('Closed', 'CL', false) RETURNING id`;
const boardId = board!.id as string;
const closedId = closed!.id as string;
await database.sql`
	INSERT INTO meeting_type_access (type_id, level, group_name) VALUES
		(${boardId}, 'public', 'member'),
		(${boardId}, 'internal', 'board'),
		(${boardId}, 'editorial', 'recorder'),
		(${boardId}, 'manage', 'chair'),
		(${closedId}, 'public', 'member')`;

const MISSING = "00000000-0000-4000-8000-000000000000";
const INTERNAL = "SECRET-SALARY-7f3a";
const PUBLIC = "Budget approved";
/** A heading scope with `title`: its heading becomes the placeholder's title, its body is internal. */
const SOURCE = `## ${PUBLIC}

Everyone sees this.

## Salary review {internal title="Personnel matter"}

${INTERNAL}
`;

const noop = async () => {};
const store = createCollabStore({
	database: db,
	bus: { publish: noop } as never,
	jobs: { enqueue: noop } as never,
	recordAttribution: noop,
});

/** The groups each user holds; `gone` has an ended session. */
const GROUPS: Record<string, string[] | "ended"> = {
	member: ["member"],
	board: ["member", "board"],
	recorder: ["member", "recorder"],
	chair: ["member", "chair"],
	outsider: [],
	gone: "ended",
};

const policy = createPolicy({
	registry: buildRegistry([corePermissions]),
	types: await loadTypeAccess(db),
	adminGroup: "admin",
});

const deps: ProtocolAccessDeps = {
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

const user = (id: string): Actor => {
	const groups = GROUPS[id];
	return {
		kind: "user",
		id,
		groups: new Set(Array.isArray(groups) ? groups : []),
	};
};
const ANONYMOUS: Actor = { kind: "anonymous" };
const SYSTEM: Actor = { kind: "system" };

/** Whether the promise is refused with 403 (the request ends with `forbidden`, as `raise` ends it). */
async function refused(promise: Promise<unknown>): Promise<boolean> {
	return promise.then(
		() => false,
		(error: unknown) => isHttpError(error, 403),
	);
}

type Patch = {
	status?: "planned" | "draft" | "publishing" | "published";
	publishedMarkdown?: string;
	publishedMarkdownPublic?: string;
	startsAtLocal?: string;
	dateOnly?: boolean;
};

let counter = 0;
/** A protocol of `typeId` with a fresh slug, its columns set as `patch` says. */
async function newProtocol(
	typeId = boardId,
	patch: Patch = {},
): Promise<string> {
	counter += 1;
	const day = Temporal.PlainDate.from("2026-11-30").add({ days: counter });
	const slug = `bm-${day}`;
	// raw-sql: a protocol row, then the columns the test sets (status, start, frozen text).
	const [row] = await database.sql`
		INSERT INTO protocol (slug, type_id) VALUES (${slug}, ${typeId}) RETURNING id`;
	const id = row!.id as string;
	await database.sql`
		UPDATE protocol SET
			status = ${patch.status ?? "planned"},
			drafted_at = CASE WHEN ${patch.status ?? "planned"} = 'planned' THEN NULL ELSE now() END,
			published_at = CASE WHEN ${patch.status ?? "planned"} = 'published' THEN now() END,
			published_markdown = ${patch.publishedMarkdown ?? null},
			published_markdown_public = ${patch.publishedMarkdownPublic ?? null},
			starts_at_local = ${patch.startsAtLocal ?? null},
			date_only = ${patch.dateOnly ?? false}
		WHERE id = ${id}`;
	return id;
}

/** Writes `text` as the protocol's source (a system edit). */
async function writeSource(protocolId: string, text: string): Promise<void> {
	const doc = new Y.Doc();
	doc.get("source").insert(0, text);
	await store.append(protocolId, Y.encodeStateAsUpdate(doc), {
		kind: "system",
	});
}

describe("readProtocolText", () => {
	it("gives a public reader the public version and an internal reader the internal one", async () => {
		const id = await newProtocol();
		await writeSource(id, SOURCE);

		const publicText = await readProtocolText(deps, id, user("member"));
		expect(publicText).toContain(PUBLIC);
		expect(publicText).toContain("```internal");
		expect(publicText).toContain("title: Personnel matter");
		expect(publicText).not.toContain(INTERNAL);

		const internalText = await readProtocolText(deps, id, user("board"));
		expect(internalText).toContain(INTERNAL);
		expect(internalText).toContain("Personnel matter");

		// The editorial level implies internal read.
		expect(await readProtocolText(deps, id, user("recorder"))).toContain(
			INTERNAL,
		);
	});

	it("gives an internal reader the public version when asked, and refuses an explicit internal request without the permission", async () => {
		const id = await newProtocol();
		await writeSource(id, SOURCE);
		const text = await readProtocolText(deps, id, user("board"), {
			version: "public",
		});
		expect(text).not.toContain(INTERNAL);
		expect(
			await refused(
				readProtocolText(deps, id, user("member"), { version: "internal" }),
			),
		).toBe(true);
		expect(
			await refused(
				readProtocolText(deps, id, ANONYMOUS, { version: "internal" }),
			),
		).toBe(true);
	});

	it("returns nothing for a missing protocol and for one the actor may not read", async () => {
		const id = await newProtocol();
		const closedProtocol = await newProtocol(closedId);
		await expect(
			readProtocolText(deps, MISSING, SYSTEM),
		).resolves.toBeUndefined();
		await expect(
			readProtocolText(deps, id, user("outsider")),
		).resolves.toBeUndefined();
		await expect(
			readProtocolText(deps, id, ANONYMOUS),
		).resolves.toBeUndefined();
		await expect(
			readProtocolText(deps, closedProtocol, ANONYMOUS),
		).resolves.toBeUndefined();
	});

	it("returns an empty text for a protocol without any document", async () => {
		const id = await newProtocol();
		await expect(readProtocolText(deps, id, user("board"))).resolves.toBe("");
		await expect(readProtocolText(deps, id, user("member"))).resolves.toBe("");
	});

	it("serves anonymous visitors the frozen public copy of a published protocol", async () => {
		const id = await newProtocol(boardId, {
			status: "published",
			publishedMarkdown: "# Frozen\n\nSECRET-FROZEN",
			publishedMarkdownPublic: "# Frozen\n\nPublic frozen",
		});
		await writeSource(id, SOURCE);
		await expect(readProtocolText(deps, id, ANONYMOUS)).resolves.toBe(
			"# Frozen\n\nPublic frozen",
		);
		await expect(readProtocolText(deps, id, user("board"))).resolves.toBe(
			"# Frozen\n\nSECRET-FROZEN",
		);
	});

	it("redacts a protocol that is being published and has no public copy yet", async () => {
		const id = await newProtocol(boardId, {
			status: "publishing",
			publishedMarkdown: "## Open\n\nAll public",
		});
		await expect(readProtocolText(deps, id, ANONYMOUS)).resolves.toBe(
			"## Open\n\nAll public",
		);
	});

	it("reads the current text of a protocol that is being published before its copies are written", async () => {
		const id = await newProtocol(boardId, { status: "publishing" });
		await writeSource(id, SOURCE);
		expect(await readProtocolText(deps, id, user("board"))).toContain(INTERNAL);
		const publicView = await readProtocolText(deps, id, user("member"));
		expect(publicView).toContain("title: Personnel matter");
		expect(publicView).not.toContain(INTERNAL);
	});

	it("ignores frozen columns of a protocol that is not frozen", async () => {
		const id = await newProtocol(boardId, {
			status: "draft",
			publishedMarkdown: "STALE-FROZEN",
			publishedMarkdownPublic: "STALE-PUBLIC",
		});
		await writeSource(id, SOURCE);
		const text = await readProtocolText(deps, id, user("board"));
		expect(text).toContain(INTERNAL);
		expect(text).not.toContain("STALE-FROZEN");
		expect(await readProtocolText(deps, id, user("member"))).not.toContain(
			"STALE-PUBLIC",
		);
	});
});

describe("attributionOf", () => {
	it("gives the authors of the text to internal readers only", async () => {
		const id = await newProtocol();
		await writeSource(id, SOURCE);
		const segments = await attributionOf(deps, id, user("board"));
		expect(segments?.map((segment) => segment.text).join("")).toContain(
			INTERNAL,
		);
		expect(await refused(attributionOf(deps, id, user("member")))).toBe(true);
	});

	it("resolves nothing for a missing protocol", async () => {
		await expect(attributionOf(deps, MISSING, SYSTEM)).resolves.toBeUndefined();
	});
});

describe("canReadInternal", () => {
	it("is true only for actors who may read internal parts", async () => {
		const id = await newProtocol();
		const check = (actor: { kind: string; id?: string }) =>
			canReadInternal(deps, actor, id);
		await expect(check({ kind: "user", id: "board" })).resolves.toBe(true);
		await expect(check({ kind: "user", id: "recorder" })).resolves.toBe(true);
		await expect(check({ kind: "user", id: "member" })).resolves.toBe(false);
		await expect(check({ kind: "user", id: "gone" })).resolves.toBe(false);
		await expect(check({ kind: "user" })).resolves.toBe(false);
		await expect(check({ kind: "anonymous" })).resolves.toBe(false);
		await expect(check({ kind: "system" })).resolves.toBe(false);
		await expect(check({ kind: "token", id: "t" })).resolves.toBe(false);
		await expect(
			canReadInternal(deps, { kind: "user", id: "board" }, MISSING),
		).resolves.toBe(false);
	});
});

describe("canRead", () => {
	it("is true for actors who may read the protocol at all", async () => {
		const id = await newProtocol();
		const closedProtocol = await newProtocol(closedId);
		const check = (actor: { kind: string; id?: string }, protocolId = id) =>
			canRead(deps, actor, protocolId);
		await expect(check({ kind: "user", id: "member" })).resolves.toBe(true);
		await expect(check({ kind: "user", id: "board" })).resolves.toBe(true);
		await expect(check({ kind: "user", id: "outsider" })).resolves.toBe(false);
		await expect(check({ kind: "user", id: "gone" })).resolves.toBe(false);
		await expect(check({ kind: "anonymous" }, closedProtocol)).resolves.toBe(
			false,
		);
		await expect(check({ kind: "user", id: "member" }, MISSING)).resolves.toBe(
			false,
		);
	});
});

describe("canEdit", () => {
	it("is true only for actors who may edit the protocol", async () => {
		const id = await newProtocol();
		const check = (actor: { kind: string; id?: string }, protocolId = id) =>
			canEdit(deps, actor, protocolId);
		await expect(check({ kind: "user", id: "recorder" })).resolves.toBe(true);
		// Reading internal parts is not enough.
		await expect(check({ kind: "user", id: "board" })).resolves.toBe(false);
		await expect(check({ kind: "user", id: "member" })).resolves.toBe(false);
		await expect(check({ kind: "user", id: "gone" })).resolves.toBe(false);
		await expect(check({ kind: "anonymous" })).resolves.toBe(false);
		await expect(check({ kind: "system" })).resolves.toBe(false);
		await expect(check({ kind: "token", id: "t" })).resolves.toBe(false);
		await expect(
			check({ kind: "user", id: "recorder" }, MISSING),
		).resolves.toBe(false);
	});
});

describe("accessChecker", () => {
	it("answers a plugin's internal-read question as canReadInternal does", async () => {
		const id = await newProtocol();
		const check = accessChecker(deps);
		await expect(
			check.canReadInternal({ kind: "user", id: "board" }, id),
		).resolves.toBe(true);
		await expect(
			check.canReadInternal({ kind: "user", id: "member" }, id),
		).resolves.toBe(false);
		await expect(
			check.canRead({ kind: "user", id: "member" }, id),
		).resolves.toBe(true);
		await expect(
			check.canEdit({ kind: "user", id: "recorder" }, id),
		).resolves.toBe(true);
	});
});

describe("protocolReader", () => {
	const reader = protocolReader(
		{ ...deps, actor: () => SYSTEM },
		parseFor,
		notWired,
		notWired,
		notWired,
		notPlanned,
		notWired,
		notWired,
	);

	it("gives the host's writers the fields of the option objects, in their positional order", async () => {
		const writeFrontMatter = vi.fn(async () => ({ changed: true }));
		const writeBlocks = vi.fn(async () => ({ changed: false }));
		const renderPdf = vi.fn(async () => undefined);
		const wired = protocolReader(
			{ ...deps, actor: () => SYSTEM },
			parseFor,
			writeFrontMatter,
			writeBlocks,
			renderPdf,
			notPlanned,
			notWired,
			notWired,
		);
		const actor = { kind: "system" } as const;
		const change = () => "x";
		const blockChange = () => undefined;
		await expect(
			wired.editFrontMatter({ protocolId: "p", key: "date", change, actor }),
		).resolves.toEqual({ changed: true });
		expect(writeFrontMatter).toHaveBeenCalledWith("p", "date", change, actor);
		await expect(
			wired.editBlocks({
				protocolId: "p",
				lang: "en",
				change: blockChange,
				actor,
			}),
		).resolves.toEqual({ changed: false });
		expect(writeBlocks).toHaveBeenCalledWith("p", "en", blockChange, actor);
		await wired.exportPdf({
			protocolId: "p",
			version: "internal",
			blockRef: "b1",
			actor,
		});
		expect(renderPdf).toHaveBeenCalledWith(
			"p",
			{ version: "internal", blockRef: "b1" },
			actor,
		);
	});

	it("hands planned protocols to the planned operations, with an empty front matter and agenda by default", async () => {
		const planned = {
			create: vi.fn(async () => ({ protocolId: "planned-1", created: true })),
			remove: vi.fn(async () => ({ deleted: true })),
		};
		const plannedReader = protocolReader(
			{ ...deps, actor: () => SYSTEM },
			parseFor,
			notWired,
			notWired,
			notWired,
			planned,
			notWired,
			notWired,
		);
		await expect(
			plannedReader.createPlanned({
				typeId: "type-1",
				originKey: "builtin:meetings/meeting:N-1",
				date: Temporal.PlainDate.from("2027-02-01"),
			}),
		).resolves.toEqual({ protocolId: "planned-1", created: true });
		expect(planned.create).toHaveBeenCalledWith({
			typeId: "type-1",
			originKey: "builtin:meetings/meeting:N-1",
			date: Temporal.PlainDate.from("2027-02-01"),
			frontMatter: {},
			agenda: [],
		});
		await expect(plannedReader.deletePlanned("planned-1")).resolves.toEqual({
			deleted: true,
		});
		expect(planned.remove).toHaveBeenCalledWith("planned-1");
	});

	it("reads the parsed tree of a protocol, and none of a missing one", async () => {
		const id = await newProtocol();
		await writeSource(id, "## Opening\n\nWelcome.\n");
		expect(await reader.readTree(id, { version: "internal" })).toMatchObject({
			type: "root",
		});
		expect(
			await reader.readTree(MISSING, { version: "public" }),
		).toBeUndefined();
	});

	it("reads the agenda with a public-safe title for an internal item, and none of a missing protocol", async () => {
		const id = await newProtocol();
		await writeSource(id, SOURCE);
		expect(await reader.readAgenda(id)).toEqual([
			{
				position: 0,
				anchor: "budget-approved",
				title: PUBLIC,
				internal: false,
			},
			{
				position: 1,
				anchor: "internal-1",
				title: "Personnel matter",
				internal: true,
			},
		]);
		expect(await reader.readAgenda(MISSING)).toBeUndefined();
	});

	it("hands an append to an agenda item to the host's appender", async () => {
		const append = vi.fn(async () => ({ changed: true }));
		const wired = protocolReader(
			{ ...deps, actor: () => SYSTEM },
			parseFor,
			notWired,
			notWired,
			notWired,
			notPlanned,
			append,
			notWired,
		);
		const input = {
			protocolId: "p",
			anchor: "budget",
			markdown: "Text.",
			actor: { kind: "system" },
		} as const;
		await expect(wired.appendToItem(input)).resolves.toEqual({ changed: true });
		expect(append).toHaveBeenCalledWith(input);
	});

	it("summarises a protocol, its date taken from the start or from the slug", async () => {
		const planned = await newProtocol();
		expect(await reader.get(planned)).toMatchObject({
			id: planned,
			status: "planned",
			hasInternal: false,
			date: expect.anything(),
		});
		expect((await reader.get(planned))?.date.toString()).toMatch(
			/^2026-12-\d{2}$/,
		);
		expect(await reader.get(MISSING)).toBeUndefined();

		const started = await newProtocol(boardId, {
			startsAtLocal: "2026-12-11 09:30:00",
		});
		expect((await reader.get(started))?.date.toString()).toBe(
			"2026-12-11T09:30:00",
		);
		const dated = await newProtocol(boardId, {
			startsAtLocal: "2026-12-11 00:00:00",
			dateOnly: true,
		});
		expect((await reader.get(dated))?.date.toString()).toBe("2026-12-11");
		// A protocol that never was a draft has no draft instant.
		expect((await reader.get(dated))?.draftedAt).toBeUndefined();
	});

	it("reads text as the system actor, in either version", async () => {
		const id = await newProtocol();
		await writeSource(id, SOURCE);
		await expect(
			reader.readText(id, { version: "internal" }),
		).resolves.toContain(INTERNAL);
		await expect(
			reader.readText(id, { version: "public" }),
		).resolves.not.toContain(INTERNAL);
	});

	it("lists attachments of a protocol and the meeting types", async () => {
		const id = await newProtocol();
		await expect(reader.listAttachments(id)).resolves.toEqual([]);
		expect(await reader.getType(boardId)).toEqual({
			id: boardId,
			name: "Board",
			shortName: "BM",
			anonymousRead: true,
		});
		expect(await reader.getType(MISSING)).toBeUndefined();
	});

	it("lists protocol ids in id order, after a cursor", async () => {
		const ids = await reader.listIds({ limit: 1000 });
		expect(ids.length).toBeGreaterThan(0);
		expect([...ids].sort()).toEqual(ids);
		const [first] = ids;
		const rest = await reader.listIds({ after: first!, limit: 1000 });
		expect(rest).toEqual(ids.slice(1));
	});
});

describe("protocolReader for somebody", () => {
	const readerOf = (actor: Actor) =>
		protocolReader(
			{ ...deps, actor: () => actor },
			parseFor,
			notWired,
			notWired,
			notWired,
			notPlanned,
			notWired,
			notWired,
		);

	const draftWithAttachments = async (typeId: string) => {
		const id = await newProtocol(typeId, { status: "draft" });
		await writeSource(id, SOURCE);
		// raw-sql: attachment rows with their files; the reader lists names and never opens a file.
		await database.sql`
			WITH file AS (
				INSERT INTO stored_file (storage_key, mime, kind, delete_after)
				SELECT ${id} || name, 'text/plain', 'attachment', now()
				FROM unnest(ARRAY['open.txt', 'secret.txt']) AS name
				RETURNING id, storage_key
			)
			INSERT INTO protocol_attachment (protocol_id, name, access, file_id)
			SELECT ${id}, substr(storage_key, 37),
				CASE WHEN storage_key LIKE '%open.txt' THEN 'public' ELSE 'internal' END, id
			FROM file`;
		return id;
	};
	const names = (files: { name: string }[]) => files.map((file) => file.name);

	it("shows nothing of a protocol the actor may not read, and lists neither it nor its type", async () => {
		const typeId = closedId;
		const id = await draftWithAttachments(typeId);
		for (const actor of [user("outsider"), ANONYMOUS]) {
			const reader = readerOf(actor);
			expect(await reader.get(id)).toBeUndefined();
			expect(await reader.readText(id, { version: "public" })).toBeUndefined();
			expect(await reader.readTree(id, { version: "public" })).toBeUndefined();
			expect(await reader.readAgenda(id)).toBeUndefined();
			expect(await reader.listAttachments(id)).toEqual([]);
			expect(await reader.getType(typeId)).toBeUndefined();
			expect(await reader.listIds({ limit: 1000 })).not.toContain(id);
			expect((await reader.find({ typeId, limit: 10 })).protocols).toEqual([]);
			expect(await refused(reader.readText(id, { version: "internal" }))).toBe(
				true,
			);
		}
	});

	it("shows a reader the public part only, and an internal reader everything", async () => {
		const typeId = boardId;
		const id = await draftWithAttachments(typeId);
		const reader = readerOf(user("member"));
		expect(await reader.get(id)).toMatchObject({ id });
		expect(await reader.getType(typeId)).toMatchObject({ id: typeId });
		expect(await reader.readText(id, { version: "public" })).not.toContain(
			INTERNAL,
		);
		expect(await refused(reader.readTree(id, { version: "internal" }))).toBe(
			true,
		);
		expect(JSON.stringify(await reader.readAgenda(id))).not.toContain(INTERNAL);
		expect(names(await reader.listAttachments(id))).toEqual(["open.txt"]);
		expect(await reader.listIds({ limit: 1000 })).toContain(id);
		expect(
			(await reader.find({ typeId, limit: 200 })).protocols.map((p) => p.id),
		).toContain(id);

		const internal = readerOf(user("board"));
		expect(await internal.readText(id, { version: "internal" })).toContain(
			INTERNAL,
		);
		expect(names(await internal.listAttachments(id))).toEqual([
			"open.txt",
			"secret.txt",
		]);
	});

	it("shows a visitor the published protocols of an open type, and fills each page with them", async () => {
		const frozen: Patch = {
			status: "published",
			publishedMarkdown: SOURCE,
			publishedMarkdownPublic: "Public.",
		};
		const published = [
			await newProtocol(boardId, frozen),
			await newProtocol(boardId, frozen),
		];
		const draft = await newProtocol(boardId, { status: "draft" });
		const visitor = readerOf(ANONYMOUS);
		expect(await visitor.getType(boardId)).toMatchObject({ id: boardId });
		expect(await visitor.get(published[0]!)).toBeDefined();
		expect(await visitor.get(draft)).toBeUndefined();
		const seen: string[] = [];
		let after: string | undefined;
		do {
			const page = await visitor.find({ typeId: boardId, after, limit: 1 });
			expect(page.protocols).toHaveLength(1);
			seen.push(...page.protocols.map((p) => p.id));
			after = page.next;
		} while (after !== undefined);
		expect(seen).toEqual(expect.arrayContaining(published));
		expect(seen).not.toContain(draft);
	});
});

describe("protocolReader.find", () => {
	const finder = protocolReader(
		{ ...deps, actor: () => SYSTEM },
		parseFor,
		notWired,
		notWired,
		notWired,
		notPlanned,
		notWired,
		notWired,
	);

	/** The listed day of each protocol, as the summary reports it, and the ids in the order `find` must give. */
	async function expectedOrder(ids: string[]): Promise<string[]> {
		const listed = await Promise.all(
			ids.map(async (id) => ({
				id,
				day: (await finder.get(id))!.date.toString().slice(0, 10),
			})),
		);
		// Plain comparison, as the database orders: dates and canonical UUID text compare bytewise.
		const before = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
		return listed
			.sort((a, b) => before(a.day, b.day) || before(a.id, b.id))
			.map((row) => row.id);
	}

	it("finds protocols by type, status and date, ordered by date then id, and pages with a cursor", async () => {
		// raw-sql: a meeting type of its own, so that no other test's protocols match.
		const [type] = await database.sql`
			INSERT INTO meeting_type (name, short_name, anonymous_read) VALUES ('Find', 'FD', false) RETURNING id`;
		const typeId = type!.id as string;
		const planned = await newProtocol(typeId);
		const early = await newProtocol(typeId, {
			status: "draft",
			startsAtLocal: "2031-03-03 09:00:00",
		});
		const late = await newProtocol(typeId, {
			status: "draft",
			startsAtLocal: "2031-03-04 10:00:00",
		});
		const dated = await newProtocol(typeId, {
			status: "draft",
			startsAtLocal: "2031-03-04 08:00:00",
		});
		const ids = [planned, early, late, dated];
		const order = await expectedOrder(ids);
		// A planned protocol has no start, so it is listed under its slug's date, which comes before 2031.
		expect(order[0]).toBe(planned);

		const everything = await finder.find({ typeId, limit: 10 });
		expect(everything.protocols.map((p) => p.id)).toEqual(order);
		expect(everything.next).toBeUndefined();

		const wide = await finder.find({ limit: 200 });
		expect(wide.protocols.map((p) => p.id)).toContain(planned);

		const drafts = await finder.find({ typeId, status: "draft", limit: 10 });
		expect(drafts.protocols.map((p) => p.id)).toEqual(
			order.filter((id) => id !== planned),
		);

		const sameDay = await finder.find({
			typeId,
			dateFrom: Temporal.PlainDate.from("2031-03-04"),
			dateTo: Temporal.PlainDate.from("2031-03-04"),
			limit: 10,
		});
		expect(sameDay.protocols.map((p) => p.id)).toEqual(
			order.filter((id) => id === late || id === dated),
		);

		const fromLater = await finder.find({
			typeId,
			dateFrom: Temporal.PlainDate.from("2031-03-04"),
			limit: 10,
		});
		expect(fromLater.protocols.map((p) => p.id)).toEqual(
			order.filter((id) => id === late || id === dated),
		);
		const untilEarly = await finder.find({
			typeId,
			dateTo: Temporal.PlainDate.from("2031-03-03"),
			limit: 10,
		});
		expect(untilEarly.protocols.map((p) => p.id)).toEqual([planned, early]);

		const first = await finder.find({ typeId, limit: 2 });
		expect(first.protocols.map((p) => p.id)).toEqual(order.slice(0, 2));
		expect(first.next).toBeDefined();
		const second = await finder.find({ typeId, limit: 2, after: first.next });
		expect(second.protocols.map((p) => p.id)).toEqual(order.slice(2));
		expect(second.next).toBeUndefined();
	});

	it("finds the protocols with a public page by their last publish, newest first, and pages with a cursor", async () => {
		// raw-sql: meeting types of their own; one allows anonymous reading.
		const [open] = await database.sql`
			INSERT INTO meeting_type (name, short_name, anonymous_read) VALUES ('Find open', 'FO', true) RETURNING id`;
		// raw-sql: see above.
		const [shut] = await database.sql`
			INSERT INTO meeting_type (name, short_name, anonymous_read) VALUES ('Find shut', 'FS', false) RETURNING id`;
		const publishedAt = async (typeId: string, at: string) => {
			const id = await newProtocol(typeId, {
				status: "published",
				publishedMarkdown: "# Full",
				publishedMarkdownPublic: "# Public",
			});
			// raw-sql: the publish time is given, to the microsecond the database keeps.
			await database.sql`UPDATE protocol SET published_at = ${at}::timestamptz WHERE id = ${id}`;
			return id;
		};
		const typeId = open!.id as string;
		const first = await publishedAt(typeId, "2031-05-01T10:00:00.000001Z");
		const last = await publishedAt(typeId, "2031-05-01T10:00:00.000002Z");
		const same = await publishedAt(typeId, "2031-05-01T10:00:00.000002Z");
		const draft = await newProtocol(typeId, { status: "draft" });
		const hidden = await publishedAt(
			shut!.id as string,
			"2031-05-02T10:00:00Z",
		);
		const newest = [last, same].sort().reverse();
		const options = { order: "published", publicOnly: true } as const;

		const all = await finder.find({ ...options, typeId, limit: 10 });
		expect(all.protocols.map((p) => p.id)).toEqual([...newest, first]);
		expect(all.next).toBeUndefined();

		// Page by page over every type: the cursor keeps the microseconds, and nothing repeats or is left out.
		const paged: string[] = [];
		let after: string | undefined;
		do {
			const page = await finder.find({ ...options, after, limit: 1 });
			paged.push(...page.protocols.map((p) => p.id));
			after = page.next;
		} while (after !== undefined);
		expect(
			paged.filter((id) => all.protocols.some((p) => p.id === id)),
		).toEqual([...newest, first]);
		expect(new Set(paged).size).toBe(paged.length);
		expect(paged).not.toContain(draft);
		expect(paged).not.toContain(hidden);

		// The order alone leaves out what was never published, and keeps the types without a public page.
		const wide = await finder.find({ order: "published", limit: 200 });
		expect(wide.protocols[0]!.id).toBe(hidden);
		expect(wide.protocols.map((p) => p.id)).not.toContain(draft);
		// A cursor belongs to its order.
		await expect(
			finder.find({ limit: 1, after: `2031-05-01T10:00:00Z|${first}` }),
		).rejects.toThrow("invalid protocol cursor");
		await expect(
			finder.find({ ...options, limit: 1, after: `2031-05-01|${first}` }),
		).rejects.toThrow("invalid protocol cursor");
	});

	it("refuses a page size outside 1 to 200 and a cursor it did not give", async () => {
		await expect(finder.find({ limit: 0 })).rejects.toThrow(
			"limit must be 1 to 200",
		);
		await expect(finder.find({ limit: 201 })).rejects.toThrow(
			"limit must be 1 to 200",
		);
		await expect(
			finder.find({ limit: 10, after: "not-a-cursor" }),
		).rejects.toThrow("invalid protocol cursor");
	});
});

describe("protocolRefOf", () => {
	it("gives the policy the protocol's type and whether its text is frozen, and nothing for a missing one", async () => {
		const planned = await newProtocol(boardId);
		const published = await newProtocol(boardId, {
			status: "published",
			publishedMarkdown: "# Full",
			publishedMarkdownPublic: "# Public",
		});
		expect(await protocolRefOf(db, planned)).toEqual({
			kind: "protocol",
			id: planned,
			typeId: boardId,
			published: false,
		});
		expect(await protocolRefOf(db, published)).toMatchObject({
			published: true,
		});
		expect(await protocolRefOf(db, MISSING)).toBeUndefined();
	});
});

describe("the document functions", () => {
	it("merges the log into the state, and saves versions", async () => {
		const id = await newProtocol();
		await writeSource(id, SOURCE);
		await writeSource(id, "Second edit\n");
		expect(await compactDocument(db, id)).toBe(2);
		await expect(readProtocolText(deps, id, user("board"))).resolves.toContain(
			"Second edit",
		);
		expect(await compactDocument(db, id)).toBe(0);
		await expect(
			saveVersion(db, {
				protocolId: id,
				upToId: 1,
				kind: "named",
				label: "Draft",
				markdown: SOURCE,
			}),
		).resolves.toEqual(expect.any(String));
	});
});

describe("the dates other protocols of the type share", () => {
	it("lists only the protocols of the type that the actor may read, in the front matter's form", async () => {
		const subject = await newProtocol(boardId, {
			startsAtLocal: "2031-03-04 10:00:00",
		});
		const readable = await newProtocol(boardId, {
			startsAtLocal: "2031-03-04 10:00:00",
		});
		const dayOnly = await newProtocol(boardId, {
			startsAtLocal: "2031-03-05 00:00:00",
			dateOnly: true,
		});
		const closedSame = await newProtocol(closedId, {
			startsAtLocal: "2031-03-04 10:00:00",
		});
		const member: Actor = {
			kind: "user",
			id: "member",
			groups: new Set(["member"]),
		};
		const outsider: Actor = {
			kind: "user",
			id: "outsider",
			groups: new Set(),
		};

		const seen = await sameDateProtocols(db, policy, member, subject);
		expect(seen).toContainEqual({
			protocolId: readable,
			date: "2031-03-04 10:00",
		});
		expect(seen).toContainEqual({ protocolId: dayOnly, date: "2031-03-05" });
		expect(seen.map((other) => other.protocolId)).not.toContain(subject);
		expect(seen.map((other) => other.protocolId)).not.toContain(closedSame);

		const none = await sameDateProtocols(db, policy, outsider, subject);
		expect(none.map((other) => other.protocolId)).not.toContain(readable);

		const system = await sameDateProtocols(
			db,
			policy,
			{ kind: "system" },
			subject,
		);
		// Another type's protocol never counts, whoever asks: the rule compares the protocols of one type.
		expect(system.map((other) => other.protocolId)).not.toContain(closedSame);
		expect(system.map((other) => other.protocolId)).toContain(readable);
	});

	it("lists nothing for a protocol that does not exist", async () => {
		await expect(
			sameDateProtocols(db, policy, { kind: "system" }, MISSING),
		).resolves.toEqual([]);
	});
});

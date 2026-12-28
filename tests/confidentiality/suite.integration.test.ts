/**
 * The confidentiality suite: a protocol whose text carries a marker in every form of
 * internal scope is read through every read path that exists, once as a public reader, and no
 * internal marker may reach it. Each new read path adds its own case here.
 */
import { displayOf } from "#lib/editor/preview/display.ts";
import { NO_OUTBOUND_POLICY } from "#lib/server/http/outbound-policy.ts";
import * as Y from "@y/y";
import { buildRegistry } from "@tingbok/plugin-sdk/runtime";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { configFor } from "../helpers/db.ts";
import { useLocale } from "../helpers/i18n.ts";
import { useTestDatabase } from "../helpers/postgres.ts";
import {
	accessOf,
	type AccessDeps,
} from "../../src/lib/server/collab/access.ts";
import { createCollabStore } from "../../src/lib/server/collab/store.ts";
import { dbConnectionOptions } from "../../src/lib/server/config.ts";
import { connect } from "../../src/lib/server/db/client.ts";
import { migrateDatabase } from "../../src/lib/server/db/migrate.ts";
import {
	attributionOf,
	accessChecker,
	protocolReader,
	readProtocolText,
	type ProtocolAccessDeps,
} from "../../src/lib/server/protocol-access/access.ts";
import {
	readableTags,
	replaceProtocolTags,
} from "../../src/lib/server/indexer/tags.ts";
import {
	compareVersions,
	CURRENT,
	listVersions,
	readVersion,
	saveCurrentVersion,
} from "../../src/lib/server/protocol-access/history.ts";
import { corePermissions } from "../../src/lib/server/permissions/core.ts";
import { createPolicy } from "../../src/lib/server/permissions/policy.ts";
import { loadTypeAccess } from "../../src/lib/server/permissions/type-access.ts";
import type { Actor } from "../../src/lib/server/permissions/types.ts";
import { redactInternal } from "../../src/lib/syntax/access.ts";
import { handleApi, type ApiEnv } from "../../src/lib/server/api/router.ts";
import { startBus, stopBus } from "../../src/lib/server/bus/index.ts";
import {
	startStorage,
	stopStorage,
	storage,
} from "../../src/lib/server/storage/index.ts";
import { startJobs, stopJobs } from "../../src/lib/server/jobs/index.ts";
import { startDatabase, stopDatabase } from "../../src/lib/server/db/index.ts";
import { CORE_OPERATIONS } from "../../src/lib/server/api/operations.ts";
import {
	pluginHtml,
	pluginPdf,
	type PluginPdfDeps,
} from "../../src/lib/server/pdf/plugin-export.ts";
import { DEFAULT_TEMPLATE } from "../../src/lib/server/pdf/default-template.ts";
import { noHooks } from "../helpers/hooks.ts";
import { pluginAttachments } from "../../src/lib/server/attachments/plugin-attachments.ts";
import { Temporal } from "#lib/time/temporal.ts";
import {
	ALL_INTERNAL_MARKERS,
	INTERNAL_MARKERS,
	PUBLIC_MARKER,
	SOURCE_FIXTURE,
} from "./fixtures.ts";

useLocale("en");
import { createSyntaxRegistry } from "../../src/lib/syntax/registry.ts";
import { parse } from "../../src/lib/syntax/parse.ts";
import { indexableTree } from "../../src/lib/server/indexer/project.ts";
import { dataOf } from "../../src/lib/server/webhooks/index.ts";

const parseRegistry = createSyntaxRegistry([]);
const refuse = async () => {
	throw new Error("not wired in this test");
};
/** The writes and the PDF of a plugin, for readers that never use them. */
const notWired = {
	edit: refuse,
	changeStatus: refuse,
	publish: refuse,
	unpublish: refuse,
	editFrontMatter: refuse,
	editBlocks: refuse,
	appendToItem: refuse,
	issueIds: refuse,
	exportPdf: refuse,
	exportHtml: refuse,
	readStoredExport: refuse,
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
// The diagnostics check against the front-matter schemas, cached on the bus.
const silent = { info() {}, warn() {}, error() {}, fatal() {} };
beforeAll(async () => {
	await startDatabase(config, { log: silent as never });
	await startBus(config, { log: silent as never });
	await startStorage(config, { log: silent as never });
	await startJobs(config, { log: silent as never });
});
afterAll(async () => {
	stopStorage();
	await stopJobs();
	await stopBus();
	await stopDatabase();
});

// raw-sql: a meeting type with its access lists, written as an admin would.
const [type] = await database.sql`
	INSERT INTO meeting_type (name, short_name, anonymous_read) VALUES ('Board', 'BM', true) RETURNING id`;
const typeId = type!.id as string;
await database.sql`
	INSERT INTO meeting_type_access (type_id, level, group_name) VALUES
		(${typeId}, 'public', 'member'),
		(${typeId}, 'internal', 'board')`;

const GROUPS: Record<string, string[]> = {
	member: ["member"],
	board: ["member", "board"],
};

const policy = createPolicy({
	registry: buildRegistry([corePermissions]),
	types: await loadTypeAccess(db),
	adminGroup: "admin",
});
const groups = {
	current: async (userId: string) => ({
		kind: "groups" as const,
		groups: new Set(GROUPS[userId] ?? []),
	}),
};
const access: ProtocolAccessDeps = {
	database: db,
	loadPolicy: async () => policy,
};
const collabAccess: AccessDeps = {
	groups,
	loadProtocol: (protocolId) =>
		db.query.protocol.findFirst({
			columns: { id: true, typeId: true, status: true },
			where: { id: protocolId },
		}),
	loadPolicy: async () => policy,
};

const noop = async () => {};
const store = createCollabStore({
	database: db,
	bus: { publish: noop } as never,
	jobs: { enqueue: noop } as never,
	recordAttribution: noop,
});

const member: Actor = {
	kind: "user",
	id: "member",
	groups: new Set(["member"]),
};
const board: Actor = {
	kind: "user",
	id: "board",
	groups: new Set(["member", "board"]),
};
const anonymous: Actor = { kind: "anonymous" };

let counter = 0;
/** A protocol with the fixture text, and with frozen copies when it is published. */
async function fixtureProtocol(published = false): Promise<string> {
	counter += 1;
	// raw-sql: a protocol row whose frozen copies follow the publishing rules.
	const [row] = await database.sql`
		INSERT INTO protocol (slug, type_id, status, drafted_at, published_at, published_markdown, published_markdown_public)
		VALUES (${`bm-2026-12-01-${counter}`}, ${typeId},
			${published ? "published" : "draft"}, now(),
			${published ? "2026-12-01T10:00:00Z" : null},
			${published ? SOURCE_FIXTURE : null},
			${published ? redactInternal(SOURCE_FIXTURE) : null})
		RETURNING id`;
	const id = row!.id as string;
	const doc = new Y.Doc();
	doc.get("source").insert(0, SOURCE_FIXTURE);
	await store.append(id, Y.encodeStateAsUpdate(doc), { kind: "system" });
	return id;
}

/** Asserts that none of the internal markers appears in `value`. */
function expectNoMarkers(value: unknown): void {
	const text = typeof value === "string" ? value : JSON.stringify(value);
	for (const marker of ALL_INTERNAL_MARKERS) {
		expect(text, `the marker ${marker} leaked`).not.toContain(marker);
	}
}

describe("confidentiality of internal parts", () => {
	it("the fixture plants a marker in every form of internal scope", () => {
		for (const marker of Object.values(INTERNAL_MARKERS)) {
			expect(SOURCE_FIXTURE).toContain(marker);
		}
		expect(SOURCE_FIXTURE).toContain(PUBLIC_MARKER);
	});

	it("an internal reader sees every marker, so the suite is not vacuous", async () => {
		const id = await fixtureProtocol();
		const text = await readProtocolText(access, id, board);
		for (const marker of ALL_INTERNAL_MARKERS) expect(text).toContain(marker);
		expect(text).toContain(PUBLIC_MARKER);
	});

	it("the text read as a public reader has no marker, and keeps the public text", async () => {
		const id = await fixtureProtocol();
		const byDefault = await readProtocolText(access, id, member);
		expectNoMarkers(byDefault);
		expect(byDefault).toContain(PUBLIC_MARKER);
		expectNoMarkers(
			await readProtocolText(access, id, board, { version: "public" }),
		);
	});

	it("the frozen public copy of a published protocol has no marker, for an anonymous reader", async () => {
		const id = await fixtureProtocol(true);
		const text = await readProtocolText(access, id, anonymous);
		expectNoMarkers(text);
		expect(text).toContain(PUBLIC_MARKER);
	});

	it("attribution, which exposes the full text, is refused to a public reader", async () => {
		const id = await fixtureProtocol();
		await expect(attributionOf(access, id, member)).rejects.toThrow();
		const segments = await attributionOf(access, id, board);
		expect(segments?.map((segment) => segment.text).join("")).toContain(
			INTERNAL_MARKERS.heading,
		);
	});

	it("history, versions and diffs are refused to public and anonymous readers", async () => {
		const id = await fixtureProtocol();
		const versionId = await saveCurrentVersion(db, {
			protocolId: id,
			kind: "named",
			label: "Before the vote",
		});
		for (const actor of [member, anonymous]) {
			await expect(listVersions(access, id, actor)).rejects.toThrow();
			await expect(readVersion(access, id, versionId, actor)).rejects.toThrow();
			await expect(readVersion(access, id, CURRENT, actor)).rejects.toThrow();
			await expect(
				compareVersions(access, id, versionId, CURRENT, actor),
			).rejects.toThrow();
		}
		const read = await readVersion(access, id, versionId, board);
		expect(read?.markdown).toContain(INTERNAL_MARKERS.heading);
		const diff = await compareVersions(access, id, versionId, CURRENT, board);
		expect(diff?.segments.map((segment) => segment.text).join("")).toContain(
			INTERNAL_MARKERS.heading,
		);
	});

	it("the plugin reader gives a public reader no marker and reports no internal access to it", async () => {
		const id = await fixtureProtocol();
		const reader = protocolReader(
			{ ...access, actor: () => member },
			parseFor,
			notWired,
			notPlanned,
		);
		expectNoMarkers(await reader.readText(id, { version: "public" }));
		expectNoMarkers(await reader.get(id));
		expectNoMarkers(await reader.find({ limit: 200 }));
		const check = accessChecker({ ...access, actor: () => member });
		expect(await check.canReadInternal(id)).toBe(false);
	});

	it("the attachments of a plugin give a public reader no internal file, neither its name nor its content", async () => {
		const id = await fixtureProtocol(true);
		const filesFor = (actor: Actor) =>
			pluginAttachments(() => ({
				hooks: noHooks,
				clock: () => Temporal.Now.instant(),
				files: {
					database: db,
					storage: storage(),
					pendingGraceSeconds: 3600,
					clock: () => Temporal.Now.instant(),
				},
				pluginId: "example:files",
				loadPolicy: async () => policy,
				actor: () => actor,
				demand: () => {},
			}));
		// Written before the protocol was published, as a published one takes no attachments.
		// raw-sql: puts the status back for the upload.
		await database.sql`UPDATE protocol SET status = 'draft' WHERE id = ${id}`;
		const secret = await filesFor({ kind: "system" }).add({
			protocolId: id,
			name: `${INTERNAL_MARKERS.heading}.txt`,
			access: "internal",
			mime: "text/plain",
			body: new TextEncoder().encode(INTERNAL_MARKERS.heading),
		});
		// raw-sql: and publishes it again.
		await database.sql`UPDATE protocol SET status = 'published' WHERE id = ${id}`;
		expect(await filesFor(board).list(id)).toEqual([secret]);
		for (const actor of [member, anonymous]) {
			expect(await filesFor(actor).list(id)).toEqual([]);
			expect(await filesFor(actor).read(id, secret.id)).toBeUndefined();
		}
	});

	it("the plugin PDF and its page give a public reader no marker, and refuse the internal version", async () => {
		const rendered: string[] = [];
		const pdfDeps: PluginPdfDeps = {
			database: db,
			access,
			loadPolicy: async () => policy,
			userLocale: async () => undefined,
			hooks: noHooks,
			storage: {} as never,
			pool: {
				render: async (page) => {
					rendered.push(`${page.html}${page.header}${page.footer}`);
					return new Uint8Array([37]);
				},
			},
			attachments: () => ({ read: async () => undefined }),
			parseOptions: parseRegistry.parseOptions,
			display: (context) => displayOf(parseRegistry, context),
			clock: () => Temporal.Now.instant(),
			template: async () => ({ template: DEFAULT_TEMPLATE, version: 1 }),
			timeZone: async () => "UTC",
		};
		const readerFor = (actor: Actor) =>
			protocolReader(
				{ ...access, actor: () => actor },
				parseFor,
				{
					...notWired,
					exportPdf: ({ protocolId, ...options }) =>
						pluginPdf(pdfDeps, protocolId, options, actor),
					exportHtml: ({ protocolId, ...options }) =>
						pluginHtml(pdfDeps, protocolId, options, actor),
				},
				notPlanned,
			);
		for (const published of [false, true]) {
			const id = await fixtureProtocol(published);
			expect(
				await readerFor(member).exportPdf({ protocolId: id }),
			).toBeDefined();
			const page = await readerFor(member).exportHtml({ protocolId: id });
			rendered.push(page!.html);
			// Whatever an anonymous reader gets back is captured too and must hold no marker.
			await readerFor(anonymous)
				.exportHtml({ protocolId: id })
				.then((page) => rendered.push(page!.html))
				.catch(() => undefined);
			await readerFor(anonymous)
				.exportPdf({ protocolId: id })
				.catch(() => undefined);
			for (const actor of [member, anonymous]) {
				await expect(
					readerFor(actor).exportPdf({ protocolId: id, version: "internal" }),
				).rejects.toThrow();
				await expect(
					readerFor(actor).exportHtml({ protocolId: id, version: "internal" }),
				).rejects.toThrow();
			}
		}
		expectNoMarkers(rendered);
		expect(rendered.join("")).toContain(PUBLIC_MARKER);
	});

	it("the collaboration room admits a public reader without internal read", async () => {
		const id = await fixtureProtocol();
		const memberAccess = await accessOf(collabAccess, "member", id);
		expect(memberAccess).toMatchObject({ kind: "granted", read: false });
		const boardAccess = await accessOf(collabAccess, "board", id);
		expect(boardAccess).toMatchObject({ kind: "granted", read: true });
	});
});

/** The name of the internal attachment of the attachment case (not part of the fixture text). */
const ATTACHMENT_MARKER = "MARKER-internal-attachment-6e1d";

describe("the REST API's protocol text", () => {
	const limitOk = {
		allowed: true,
		count: 1,
		limit: 1000,
		remaining: 999,
		resetAt: Temporal.Now.instant(),
		retryAfterSeconds: 60,
	};
	const api: ApiEnv = {
		operations: CORE_OPERATIONS,
		deps: access,
		loadPolicy: async () => policy,
		verifyKey: async () => ({ kind: "refused" }),
		limit: async () => limitOk,
		document: () => ({}),
		directory: async () => [{ name: "anna", archived: true }],
		items: async () => ({ earlierOccurrences: [], knownNamespaces: [] }),
		writes: {
			appendToItem: async () => ({ anchor: "unused" }),
			publish: async () => {},
		},
	};

	/** The answer of one GET through the router, as the given actor. */
	async function call(path: string, actor: Actor) {
		const url = new URL(`http://tingbok.test/api/v1${path}`);
		const response = await handleApi(
			{
				method: "GET",
				url,
				request: new Request(url),
				actor,
				ip: "192.0.2.1",
				locale: "en",
				auditRequest: { ip: "192.0.2.1" },
			},
			api,
		);
		return { status: response.status, text: await response.text() };
	}

	/** The markdown of a protocol through the router, as the given actor. */
	async function markdown(id: string, actor: Actor, query = "") {
		return call(`/protocols/${id}/markdown${query}`, actor);
	}

	it("gives a visitor and a member only the public version of a published protocol", async () => {
		const id = await fixtureProtocol(true);
		for (const actor of [anonymous, member]) {
			const { status, text } = await markdown(id, actor);
			expect(status).toBe(200);
			expect(text).toContain(PUBLIC_MARKER);
			expectNoMarkers(text);
		}
	});

	it("gives no visitor the text of a draft, and a member the public version by default", async () => {
		const id = await fixtureProtocol();
		expect((await markdown(id, anonymous)).status).toBe(401);
		const { text } = await markdown(id, member);
		expectNoMarkers(text);
	});

	it("gives the internal version only to a reader who may read it, and refuses it to the rest", async () => {
		const id = await fixtureProtocol();
		const internal = await markdown(id, board, "?version=internal");
		expect(internal.status).toBe(200);
		for (const marker of ALL_INTERNAL_MARKERS)
			expect(internal.text).toContain(marker);
		const refused = await markdown(id, member, "?version=internal");
		expect(refused.status).toBe(403);
		expectNoMarkers(refused.text);
		expect((await markdown(id, board)).text).not.toContain(
			INTERNAL_MARKERS.heading,
		);
	});

	it("gives a public reader no internal attachment and no internal agenda heading", async () => {
		const id = await fixtureProtocol(true);
		// raw-sql: an internal attachment whose name carries a marker, as the attachment rows hold it.
		const key = `files/confidentiality-${id}`;
		const [file] = await database.sql`
			INSERT INTO stored_file (storage_key, state, size, sha256, mime, kind, delete_after)
			VALUES (${key}, 'committed', 10, ${"0".repeat(64)}, 'application/pdf', 'attachment', now())
			RETURNING id`;
		await database.sql`
			INSERT INTO protocol_attachment (protocol_id, name, access, file_id)
			VALUES (${id}, ${`Board ${ATTACHMENT_MARKER}.pdf`}, 'internal', ${file!.id})`;

		const attachments = await call(`/protocols/${id}/attachments`, anonymous);
		expect(attachments.status).toBe(200);
		expect(attachments.text).not.toContain(ATTACHMENT_MARKER);
		expectNoMarkers(attachments.text);
		const agenda = await call(`/protocols/${id}/agenda`, anonymous);
		expect(agenda.status).toBe(200);
		expect(agenda.text).not.toContain("Salary review");
		expectNoMarkers(agenda.text);

		// The reader of the internal text sees the internal attachment, so the case is not vacuous.
		const internal = await call(`/protocols/${id}/attachments`, board);
		expect(internal.text).toContain(ATTACHMENT_MARKER);
	});

	it("gives a public reader no internal file, and the bytes of an internal file to no one but the reader of internal text", async () => {
		const id = await fixtureProtocol(true);
		// raw-sql: an internal attachment whose bytes carry a marker, as the attachment rows hold it.
		const key = `files/confidentiality-download-${id}`;
		await storage().put(key, new TextEncoder().encode(ATTACHMENT_MARKER), {
			mime: "text/plain",
		});
		const [file] = await database.sql`
			INSERT INTO stored_file (storage_key, state, size, sha256, mime, kind, delete_after)
			VALUES (${key}, 'committed', ${ATTACHMENT_MARKER.length}, ${"0".repeat(64)}, 'text/plain', 'attachment', now())
			RETURNING id`;
		const [attachment] = await database.sql`
			INSERT INTO protocol_attachment (protocol_id, name, access, file_id)
			VALUES (${id}, ${`Download ${ATTACHMENT_MARKER}.txt`}, 'internal', ${file!.id})
			RETURNING id`;
		const path = `/protocols/${id}/attachments/${attachment!.id}`;

		for (const actor of [anonymous, member]) {
			const { status, text } = await call(path, actor);
			expect(status).not.toBe(200);
			expect(text).not.toContain(ATTACHMENT_MARKER);
			expectNoMarkers(text);
		}
		// The reader of the internal text gets the bytes, so the case is not vacuous.
		const internal = await call(path, board);
		expect(internal.status).toBe(200);
		expect(internal.text).toContain(ATTACHMENT_MARKER);
	});

	it("gives a visitor and a member no internal text in the diagnostics, in either version asked for publicly", async () => {
		const id = await fixtureProtocol(true);
		for (const actor of [anonymous, member]) {
			const { status, text } = await call(
				`/protocols/${id}/diagnostics`,
				actor,
			);
			expect(status).toBe(200);
			expectNoMarkers(text);
		}
		const refused = await call(
			`/protocols/${id}/diagnostics?version=internal`,
			member,
		);
		expect(refused.status).toBe(403);
		expectNoMarkers(refused.text);
	});
});

describe("confidentiality of webhook payloads", () => {
	it("a protocol event's data carries no document text and no internal marker", async () => {
		const id = await fixtureProtocol(true);
		const deps = {
			database: db,
			jobs: { enqueue: noop },
			hooks: noHooks,
			clock: () => Temporal.Now.instant(),
			settingsKey: new Uint8Array(32),
			policy: NO_OUTBOUND_POLICY,
			publicUrl: "https://tingbok.example",
		} as never;
		const data = await dataOf(
			{
				id: "0194f0a0-0000-7000-8000-0000000000ff",
				name: "core:protocol.published",
				payload: { protocolId: id },
				createdAt: {} as never,
			},
			deps,
		);
		expectNoMarkers(data);
		expect(data).toMatchObject({ protocolId: id });
		expect(data).toHaveProperty("title", expect.stringMatching(/^Board/));
	});
});

describe("confidentiality of the #tag completion", () => {
	/** A tag that only the internal parts of a protocol use (the public text does not contain it). */
	const TAG_MARKER = "internal-tag-6e1d";

	it("gives a public reader and an anonymous caller no tag from internal text, and the internal reader sees it", async () => {
		const id = await fixtureProtocol();
		await db.transaction((tx) => replaceProtocolTags(tx, id, [TAG_MARKER]));

		expect(await readableTags(db, policy, member)).not.toContain(TAG_MARKER);
		expect(await readableTags(db, policy, anonymous)).not.toContain(TAG_MARKER);
		// The internal reader sees it, so the case is not vacuous.
		expect(await readableTags(db, policy, board)).toContain(TAG_MARKER);
	});
});

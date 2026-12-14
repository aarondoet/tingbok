/**
 * The confidentiality suite: a protocol whose text carries a marker in every form of
 * internal scope is read through every read path that exists, once as a public reader, and no
 * internal marker may reach it. Each new read path adds its own case here.
 */
import * as Y from "@y/y";
import { buildRegistry } from "@tingbok/plugin-sdk/runtime";
import { afterAll, describe, expect, it } from "vitest";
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
	canReadInternal,
	protocolReader,
	readProtocolText,
	type ProtocolAccessDeps,
} from "../../src/lib/server/protocol-access/access.ts";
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
import {
	pluginPdf,
	type PluginPdfDeps,
} from "../../src/lib/server/pdf/plugin-export.ts";
import { DEFAULT_TEMPLATE } from "../../src/lib/server/pdf/default-template.ts";
import { noHooks } from "../helpers/hooks.ts";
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

const parseRegistry = createSyntaxRegistry([]);
/** The front-matter write is not used by these reads. */
const notWired = async () => {
	throw new Error("the front-matter write is not wired in this test");
};
/** The tree a plugin reads, parsed with the core registry (no plugin contributes syntax here). */
const parseFor = (text: string) =>
	indexableTree(parse(text, parseRegistry.parseOptions), parseRegistry);

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 4);
afterAll(close);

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
	groups,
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
		const reader = protocolReader(access, parseFor, notWired, notWired);
		expectNoMarkers(await reader.readText(id, { version: "public" }));
		expectNoMarkers(await reader.get(id));
		expectNoMarkers(await reader.listAttachments(id));
		expect(
			await canReadInternal(access, { kind: "user", id: "member" }, id),
		).toBe(false);
	});

	it("the plugin PDF gives a public reader no marker in the rendered page, and refuses the internal version", async () => {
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
			clock: () => Temporal.Now.instant(),
			template: async () => ({ template: DEFAULT_TEMPLATE, version: 1 }),
			timeZone: async () => "UTC",
		};
		const reader = protocolReader(
			access,
			parseFor,
			notWired,
			(id, options, actor) => pluginPdf(pdfDeps, id, options, actor),
		);
		for (const published of [false, true]) {
			const id = await fixtureProtocol(published);
			expect(
				await reader.exportPdf(id, {}, { kind: "user", id: "member" }),
			).toBeDefined();
			// Whatever an anonymous reader gets back is captured too and must hold no marker.
			await reader
				.exportPdf(id, {}, { kind: "anonymous" })
				.catch(() => undefined);
			await expect(
				reader.exportPdf(
					id,
					{ version: "internal" },
					{ kind: "user", id: "member" },
				),
			).rejects.toThrow();
			await expect(
				reader.exportPdf(id, { version: "internal" }, { kind: "anonymous" }),
			).rejects.toThrow();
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

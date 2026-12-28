/**
 * `pluginPdf` (`ctx.protocols.exportPdf`) against PostgreSQL: the protocol's text is read through the
 * protocol access, and the export rules decide what comes back. Rendering goes to
 * a fake pool (the Chromium pool has its own tests); the policy answers the two permissions the export
 * checks.
 */
import { displayOf } from "#lib/editor/preview/display.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { isHttpError } from "@sveltejs/kit";
import * as Y from "@y/y";
import { Readable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import type { CoreHooks } from "../hook-points.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { createCollabStore } from "../collab/store.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect, type Database } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import {
	meetingType,
	protocolExport,
	storedFile,
	user,
} from "../db/schema/index.ts";
import type { ProtocolAccessDeps } from "../protocol-access/index.ts";
import type { Policy } from "../permissions/policy.ts";
import type { Actor } from "../permissions/types.ts";
import type { Storage } from "../storage/types.ts";
import { DEFAULT_TEMPLATE } from "./default-template.ts";
import {
	pluginHtml,
	pluginPdf,
	type PluginPdfDeps,
	pluginStoredExport,
} from "./plugin-export.ts";

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 8);
afterAll(close);

/** A `note` block type, the only one these blocks need (the core registry has none). */
const BLOCK_OPTIONS = {
	blocks: {
		fingerprint: "t",
		find: (name: string) =>
			name === "note"
				? {
						pluginId: "x",
						contribution: { lang: "note", bare: "markdown", body: "markdown" },
					}
				: undefined,
	} as never,
};

const PDF = new Uint8Array([37, 80, 68, 70]);
const PUBLIC = "Budget approved";
const SECRET = "SECRET-SALARY-7f3a";
const SOURCE = `## ${PUBLIC}

Everyone sees this.

## Salary review {internal title="Personnel matter"}

${SECRET}
`;
const BLOCKS = `Intro text

\`\`\`note
---
id: N-1
---
First note body
\`\`\`
`;

const READER = "00000000-0000-4000-8000-0000000000d1";
const MEMBER = "00000000-0000-4000-8000-0000000000b1";
const UNSAVED = "00000000-0000-4000-8000-0000000000e1";

const AS_READER: Actor = {
	kind: "user",
	id: READER,
	groups: new Set(["readers"]),
};
const AS_MEMBER: Actor = {
	kind: "user",
	id: MEMBER,
	groups: new Set(["members"]),
};
const AS_UNSAVED: Actor = { ...AS_MEMBER, id: UNSAVED } as Actor;

/** The two permissions the export checks: a visitor and the members read the public version, readers the internal one. */
const policy = {
	can(actor: Actor, permission: string) {
		if (permission === "core:protocol.read") {
			return (
				actor.kind === "anonymous" ||
				actor.kind === "system" ||
				(actor.kind === "user" && actor.groups.size > 0)
			);
		}
		if (permission === "core:protocol.read-internal") {
			return (
				actor.kind === "system" ||
				(actor.kind === "user" && actor.groups.has("readers"))
			);
		}
		return false;
	},
} as unknown as Policy;

const access = {
	database: db,
	loadPolicy: async () => policy,
} as unknown as ProtocolAccessDeps;

const storage = {
	get: async () => {
		throw new Error("no stored export in this test");
	},
} as unknown as Storage;

/** Hooks without a handler: a block renders its own body. */
const innerHooks = {
	run: async (
		_point: string,
		payload: unknown,
		options?: { inner?: (payload: unknown) => unknown },
	) => (options?.inner ? options.inner(payload) : []),
} as unknown as CoreHooks;

const deps: PluginPdfDeps = {
	database: db as Database,
	access,
	loadPolicy: async () => policy,
	userLocale: async (userId) => (userId === UNSAVED ? undefined : "de"),
	hooks: innerHooks,
	storage,
	pool: { render: async () => PDF },
	attachments: () => ({ read: async () => undefined }),
	parseOptions: BLOCK_OPTIONS as never,
	display: (context) => displayOf(createSyntaxRegistry([]), context),
	clock: () => Temporal.Instant.from("2027-01-02T10:00:00Z"),
	template: async () => ({ template: DEFAULT_TEMPLATE, version: 1 }),
	timeZone: async () => "UTC",
};

const noop = async () => {};
const store = createCollabStore({
	database: db,
	bus: { publish: noop } as never,
	jobs: { enqueue: noop } as never,
	recordAttribution: noop,
});

let typeId = "";
let counter = 0;

/** A draft protocol of the type with `text` as its source. */
async function protocolWith(text: string) {
	counter += 1;
	const slug = `oboard-2027-01-${String(counter).padStart(2, "0")}`;
	// raw-sql: a protocol row without the template's front matter, so `text` is the whole source.
	const [row] = await database.sql`
		INSERT INTO protocol (slug, type_id) VALUES (${slug}, ${typeId}) RETURNING id`;
	const id = row!.id as string;
	const doc = new Y.Doc();
	doc.get("source").insert(0, text);
	await store.append(id, Y.encodeStateAsUpdate(doc), { kind: "system" });
	// raw-sql: a draft, as the lifecycle sets it.
	await database.sql`UPDATE protocol SET status = 'draft', drafted_at = now(),
		published_markdown = NULL, published_markdown_public = NULL
		WHERE id = ${id}`;
	return { id, slug };
}

beforeAll(async () => {
	const [type] = await db
		.insert(meetingType)
		.values({ name: "Open board", shortName: "Oboard", anonymousRead: true })
		.returning({ id: meetingType.id });
	typeId = type!.id;
	await db.insert(user).values(
		[READER, MEMBER].map((id) => ({
			id,
			name: id.slice(-2),
			email: `${id.slice(-2)}@example.org`,
			locale: "de",
		})),
	);
});

/** The HTTP status of a refusal, or a failure when the call succeeds. */
async function refusalOf(promise: Promise<unknown>): Promise<number> {
	try {
		await promise;
	} catch (thrown) {
		if (isHttpError(thrown)) return thrown.status;
		throw thrown;
	}
	throw new Error("expected a refusal");
}

describe("pluginPdf", () => {
	it("renders the public version by default, as a file named after the protocol", async () => {
		const { id, slug } = await protocolWith(SOURCE);
		const file = await pluginPdf(deps, id, {}, AS_MEMBER);
		expect(file).toEqual({
			bytes: PDF,
			filename: `${slug}.pdf`,
			stored: false,
		});
	});

	it("renders the internal version for a reader with the internal permission", async () => {
		const { id, slug } = await protocolWith(SOURCE);
		const file = await pluginPdf(deps, id, { version: "internal" }, AS_READER);
		expect(file).toEqual({
			bytes: PDF,
			filename: `${slug}.pdf`,
			stored: false,
		});
	});

	it("refuses the internal version to a user without the internal permission", async () => {
		const { id } = await protocolWith(SOURCE);
		expect(
			await refusalOf(pluginPdf(deps, id, { version: "internal" }, AS_MEMBER)),
		).toBe(403);
	});

	it("serves the public version to an anonymous actor and to the system actor", async () => {
		const { id } = await protocolWith(SOURCE);
		expect(await pluginPdf(deps, id, {}, { kind: "anonymous" })).toBeDefined();
		expect(
			await pluginPdf(deps, id, { version: "internal" }, { kind: "system" }),
		).toBeDefined();
	});

	it("renders the block the id names, and nothing for an unknown block", async () => {
		const { id, slug } = await protocolWith(BLOCKS);
		expect(await pluginPdf(deps, id, { blockRef: "N-1" }, AS_MEMBER)).toEqual({
			bytes: PDF,
			filename: `${slug}-N-1.pdf`,
			stored: false,
		});
		expect(
			await pluginPdf(deps, id, { blockRef: "N-9" }, AS_MEMBER),
		).toBeUndefined();
	});

	it("is undefined for a protocol that does not exist", async () => {
		expect(
			await pluginPdf(
				deps,
				"00000000-0000-4000-8000-0000000000f0",
				{},
				AS_MEMBER,
			),
		).toBeUndefined();
	});

	it("refuses a user the type is closed to, and an API key without the scope", async () => {
		const { id } = await protocolWith(SOURCE);
		const outsider: Actor = { kind: "user", id: "u-out", groups: new Set() };
		expect(await refusalOf(pluginPdf(deps, id, {}, outsider))).toBe(403);
		const key: Actor = { kind: "token", id: "t", scopes: new Set() };
		expect(await refusalOf(pluginPdf(deps, id, {}, key))).toBe(403);
	});

	it("renders for a user without an account row, in the default language", async () => {
		const { id } = await protocolWith(SOURCE);
		expect(await pluginPdf(deps, id, {}, AS_UNSAVED)).toBeDefined();
	});
});

describe("pluginHtml", () => {
	it("gives the page of the PDF in the user's language, with the text of the version", async () => {
		const { id, slug } = await protocolWith(SOURCE);
		const page = (await pluginHtml(deps, id, {}, AS_MEMBER))!;
		expect(page.filename).toBe(`${slug}.html`);
		expect(page.html).toMatch(/^<!doctype html>\n<html lang="de">/);
		expect(page.html).toContain(PUBLIC);
		expect(page.html).not.toContain(SECRET);
		const internal = await pluginHtml(
			deps,
			id,
			{ version: "internal" },
			AS_READER,
		);
		expect(internal!.html).toContain(SECRET);
	});

	it("speaks the language that is asked for, or English to a visitor", async () => {
		const { id } = await protocolWith(SOURCE);
		const visitor: Actor = { kind: "anonymous" };
		expect((await pluginHtml(deps, id, {}, visitor))!.html).toContain(
			'<html lang="en">',
		);
		for (const actor of [visitor, AS_MEMBER]) {
			const page = await pluginHtml(deps, id, { locale: "fr" }, actor);
			expect(page!.html).toContain('<html lang="fr">');
		}
	});

	it("renders one block, and nothing for a block or a protocol that does not exist", async () => {
		const { id, slug } = await protocolWith(BLOCKS);
		const block = (blockRef: string, of = id) =>
			pluginHtml(deps, of, { blockRef }, AS_MEMBER);
		const page = (await block("N-1"))!;
		expect(page.filename).toBe(`${slug}-N-1.html`);
		expect(page.html).toContain("First note body");
		expect(page.html).not.toContain("Intro text");
		expect(await block("N-9")).toBeUndefined();
		expect(await block("N-1", UNSAVED)).toBeUndefined();
	});

	it("refuses whom the PDF refuses", async () => {
		const { id } = await protocolWith(SOURCE);
		expect(
			await refusalOf(pluginHtml(deps, id, { version: "internal" }, AS_MEMBER)),
		).toBe(403);
		const outsider: Actor = { kind: "user", id: "u-out", groups: new Set() };
		expect(await refusalOf(pluginHtml(deps, id, {}, outsider))).toBe(403);
	});
});

describe("pluginStoredExport", () => {
	const KIND = "test:sheets/sheet:S-1";

	/** A published protocol with one stored export. */
	async function published(kind = KIND) {
		const made = await protocolWith(SOURCE);
		const [file] = await db
			.insert(storedFile)
			.values({
				kind: "export",
				state: "committed",
				storageKey: `test/${made.id}`,
				size: 4,
				sha256: "0".repeat(64),
				mime: "application/pdf",
				deleteAfter: Temporal.Now.instant().add({ hours: 1 }),
			})
			.returning({ id: storedFile.id });
		await db.insert(protocolExport).values({
			protocolId: made.id,
			kind,
			access: "public",
			fileId: file!.id,
			templateVersion: 1,
		});
		// raw-sql: a published protocol as publishing leaves it, without running a publish.
		await database.sql`UPDATE protocol SET status = 'published', published_at = now(),
			published_markdown = ${SOURCE}, published_markdown_public = ${PUBLIC}
			WHERE id = ${made.id}`;
		return made;
	}

	const holding: PluginPdfDeps = {
		...deps,
		storage: {
			get: async () => ({ body: Readable.from([PDF]) }),
		} as unknown as Storage,
	};
	const read = (
		protocolId: string,
		over: { kind?: string; pluginId?: string; actor?: Actor } = {},
		from = holding,
	) =>
		pluginStoredExport(
			from,
			over.pluginId ?? "test:sheets",
			{ protocolId, kind: over.kind ?? KIND },
			over.actor ?? { kind: "anonymous" },
		);

	it("serves a plugin's own file of a published protocol", async () => {
		const { id, slug } = await published();
		const file = await read(id);
		expect(file?.filename).toBe(`${slug}-S-1.pdf`);
		expect([...file!.bytes]).toEqual([...PDF]);
		expect(await read(id, { kind: "test:sheets/sheet:S-2" })).toBeUndefined();
	});

	it("tells the PDF kept at publishing from one that is rendered now", async () => {
		const { id } = await published("protocol");
		const kept = await pluginPdf(holding, id, {}, { kind: "system" });
		expect(kept?.stored).toBe(true);
		expect([...kept!.bytes]).toEqual([...PDF]);
		const version = "internal";
		const other = await pluginPdf(holding, id, { version }, { kind: "system" });
		expect(other?.stored).toBe(false);
	});

	it("gives nothing of another plugin, an unpublished or a missing protocol", async () => {
		const { id } = await published();
		expect(await read(id, { pluginId: "test:other" })).toBeUndefined();
		const draft = await protocolWith(SOURCE);
		expect(await read(draft.id)).toBeUndefined();
		expect(await read("00000000-0000-4000-8000-0000000000aa")).toBeUndefined();
	});

	it("refuses a reader without the permission", async () => {
		const { id } = await published();
		const closed = {
			...holding,
			loadPolicy: async () => ({ can: () => false }) as unknown as Policy,
		};
		expect(await refusalOf(read(id, {}, closed))).toBe(401);
		expect(
			await refusalOf(read(id, { actor: { kind: "system" } }, closed)),
		).toBe(403);
		expect(
			await refusalOf(
				read(id, { actor: { kind: "token", id: "t", scopes: new Set() } }),
			),
		).toBe(403);
	});
});

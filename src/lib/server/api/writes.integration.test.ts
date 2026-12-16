/*
 * The REST API's writes against a real database and the real policy: an API key appends to an agenda
 * item and the text is attributed to the key; the write refuses a session, a visitor, a published
 * protocol and an invalid body; publishing is refused without its scope and runs for a key that holds it.
 */
import * as Y from "@y/y";
import { buildRegistry } from "@tingbok/plugin-sdk/runtime";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { dbConnectionOptions } from "../config.ts";
import { consumeRateLimit } from "../ratelimit/limiter.ts";
import { startBus, stopBus } from "../bus/index.ts";
import { startDatabase, stopDatabase } from "../db/index.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { recordAttribution } from "../collab/attribution.ts";
import { createCollabStore } from "../collab/store.ts";
import { corePermissions } from "../permissions/core.ts";
import { createPolicy } from "../permissions/policy.ts";
import { loadTypeAccess } from "../permissions/type-access.ts";
import type { Actor } from "../permissions/types.ts";
import type { ProtocolAccessDeps } from "../protocol-access/access.ts";
import { createSyntaxRegistry } from "../../syntax/registry.ts";
import { appendToAgendaItem } from "../protocol-access/append.ts";
import { readDocument, SOURCE_TEXT } from "../protocol-access/document.ts";
import { CORE_OPERATIONS, type ApiWrites } from "./operations.ts";
import { handleApi, type ApiCall, type ApiEnv } from "./router.ts";

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 4);
const silent = { info() {}, warn() {}, error() {}, fatal() {} };
beforeAll(async () => {
	await startDatabase(config, { log: silent as never });
	await startBus(config, { log: silent as never });
});
afterAll(async () => {
	await stopBus();
	await stopDatabase();
	await close();
});

const noop = async () => {};
const store = createCollabStore({
	database: db,
	bus: { publish: noop } as never,
	jobs: { enqueue: noop } as never,
	recordAttribution,
});
const deps: ProtocolAccessDeps = {
	database: db,
	loadPolicy: async () => policy,
	groups: {
		current: async () => ({ kind: "groups", groups: new Set(["member"]) }),
	},
};

// raw-sql: a meeting type open to members, and the keys the writes run with (their scopes are the
// only thing they hold on every type).
const [type] = await database.sql`
	INSERT INTO meeting_type (name, short_name, anonymous_read) VALUES ('Board', 'BM', true) RETURNING id`;
const typeId = type!.id as string;
await database.sql`
	INSERT INTO meeting_type_access (type_id, level, group_name) VALUES
		(${typeId}, 'public', 'member'),
		(${typeId}, 'internal', 'board')`;
const [editing, publishing, reading] = await database.sql`
	INSERT INTO api_key (name, start, key_hash, scopes) VALUES
		('Editor', 'tbk_e', 'hash-editor', ARRAY['core:protocol.edit']::text[]),
		('Publisher', 'tbk_p', 'hash-publisher', ARRAY['core:protocol.edit', 'core:protocol.publish']::text[]),
		('Reader', 'tbk_r', 'hash-reader', ARRAY['core:protocol.read']::text[])
	RETURNING id`.then((rows) => rows.map((row) => row.id as string));
// raw-sql: a signed-in member, who must not be able to write through the API.
const [member] = await database.sql`
	INSERT INTO "user" (name, email, locale) VALUES ('Member', 'member@example.test', 'en') RETURNING id`.then(
	(rows) => rows.map((row) => row.id as string),
);

// The policy is loaded after the fixtures, so it knows the meeting type.
const policy = createPolicy({
	registry: buildRegistry([corePermissions]),
	types: await loadTypeAccess(db),
	adminGroup: "admin",
});

const KEYS: Record<string, Actor> = {
	[editing!]: {
		kind: "token",
		id: editing!,
		scopes: new Set(["core:protocol.edit"]),
	},
	[publishing!]: {
		kind: "token",
		id: publishing!,
		scopes: new Set(["core:protocol.edit", "core:protocol.publish"]),
	},
	[reading!]: {
		kind: "token",
		id: reading!,
		scopes: new Set(["core:protocol.read"]),
	},
};
/** The bearer secrets of the test keys: `tbk_` and the letter of the key. */
const SECRETS: Record<string, Actor> = {
	tbk_e: KEYS[editing!]!,
	tbk_p: KEYS[publishing!]!,
	tbk_r: KEYS[reading!]!,
};
const MEMBER: Actor = {
	kind: "user",
	id: member!,
	groups: new Set(["member"]),
};
const BOARD: Actor = {
	kind: "user",
	id: member!,
	groups: new Set(["member", "board"]),
};
const ANONYMOUS: Actor = { kind: "anonymous" };

const published: Array<{ protocolId: string; version: number; actor: Actor }> =
	[];
const writes: ApiWrites = {
	appendToItem: (input) =>
		appendToAgendaItem(
			{
				database: db,
				loadPolicy: async () => policy,
				registry: () => registry,
				appendIn: store.appendIn,
				afterCommit: () => {},
			},
			input,
		),
	publish: async (input) => {
		published.push({
			protocolId: input.protocolId,
			version: input.version,
			actor: input.actor,
		});
	},
};

/** The syntax registry of the core (no plugins): the parse options the appends read the text with. */

const registry = createSyntaxRegistry([]);

let counter = 0;
async function newProtocol(
	text: string,
	status: "draft" | "published" = "draft",
): Promise<string> {
	counter += 1;
	// raw-sql: a protocol row; a published one has its frozen copies, as publishing writes them.
	const [row] = await database.sql`
		INSERT INTO protocol (slug, type_id, status, drafted_at, published_at, published_markdown, published_markdown_public)
		VALUES (${`bm-2026-12-${String(counter).padStart(2, "0")}`}, ${typeId}, ${status}, now(),
			${status === "published" ? "2026-12-01T10:00:00Z" : null},
			${status === "published" ? text : null}, ${status === "published" ? text : null})
		RETURNING id`;
	const id = row!.id as string;
	const doc = new Y.Doc();
	doc.get(SOURCE_TEXT).insert(0, text);
	await store.append(id, Y.encodeStateAsUpdate(doc), { kind: "system" });
	return id;
}

/** The source text of a protocol, read as the editors read it. */
async function sourceOf(protocolId: string): Promise<string> {
	return db.transaction(async (tx) => {
		const { doc } = await readDocument(tx, protocolId);
		return doc.get(SOURCE_TEXT).toString() as string;
	});
}

/** Runs one write (a POST with a JSON body) through the router, as the given caller. */
/** The router's environment of this instance, as the tests run it. */
function environment(): ApiEnv {
	return {
		operations: CORE_OPERATIONS,
		deps,
		loadPolicy: async () => policy,
		verifyKey: async (secret) => {
			const actor = SECRETS[secret];
			return actor ? { kind: "accepted", actor } : { kind: "refused" };
		},
		limit: (rule) =>
			consumeRateLimit(rule, {
				database: db,
				clock: () => Temporal.Now.instant(),
			}),
		document: () => ({}),
		directory: async () => [],
		items: async () => ({ earlierOccurrences: [], knownNamespaces: [] }),
		writes,
	};
}

/** Runs one request through the router, as the given caller: a write with a JSON body, or a read. */
async function send(
	method: "GET" | "POST",
	path: string,
	body: unknown,
	caller: { key?: string; actor?: Actor } = {},
) {
	const url = new URL(`http://tingbok.test/api/v1${path}`);
	const headers: Record<string, string> = {
		"content-type": "application/json",
	};
	if (caller.key) headers.authorization = `Bearer tbk_${caller.key}`;
	const call: ApiCall = {
		method,
		url,
		request: new Request(url, {
			method,
			headers,
			body: method === "GET" ? undefined : JSON.stringify(body),
		}),
		actor: caller.actor ?? ANONYMOUS,
		ip: "198.51.100.9",
		locale: "en",
		auditRequest: { ip: "198.51.100.9" },
	};
	const response = await handleApi(call, environment());
	return { status: response.status, body: await response.json() };
}

const post = (
	path: string,
	body: unknown,
	caller: { key?: string; actor?: Actor } = {},
) => send("POST", path, body, caller);

const TEXT = "## One\n\nAlpha.\n\n## Two\n\nBeta.\n";
const APPEND = (protocolId: string, anchor: string) =>
	`/protocols/${protocolId}/agenda/${anchor}/append`;

describe("appending to an agenda item over the API", () => {
	it("appends the text for an API key, and the key is the author of it", async () => {
		const id = await newProtocol(TEXT);
		const response = await post(
			APPEND(id, "one"),
			{ markdown: "Added through the API." },
			{ key: "e" },
		);
		expect(response).toEqual({ status: 200, body: { anchor: "one" } });
		expect(await sourceOf(id)).toBe(
			"## One\n\nAlpha.\n\nAdded through the API.\n\n## Two\n\nBeta.\n",
		);
		const [row] = await database.sql`
			SELECT actor_kind, api_key_id FROM document_update
			WHERE protocol_id = ${id} ORDER BY id DESC LIMIT 1`;
		expect(row).toMatchObject({ actor_kind: "api", api_key_id: editing });
	});

	it("refuses a signed-in user and a visitor: only an API key writes", async () => {
		const id = await newProtocol(TEXT);
		for (const caller of [{ actor: MEMBER }, { actor: ANONYMOUS }]) {
			const response = await post(
				APPEND(id, "one"),
				{ markdown: "No." },
				caller,
			);
			expect(response.status).toBe(401);
		}
		expect(await sourceOf(id)).toBe(TEXT);
	});

	it("refuses a key that may only read", async () => {
		const id = await newProtocol(TEXT);
		const response = await post(
			APPEND(id, "one"),
			{ markdown: "No." },
			{ key: "r" },
		);
		expect(response).toMatchObject({
			status: 403,
			body: { code: "forbidden" },
		});
	});

	it("answers 400 for a body that is not JSON or has no markdown", async () => {
		const id = await newProtocol(TEXT);
		for (const body of ["{", { text: "wrong field" }]) {
			const response = await post(APPEND(id, "one"), body, { key: "e" });
			expect(response).toMatchObject({
				status: 400,
				body: { code: "invalid-input" },
			});
		}
	});

	it("refuses a published protocol with 409", async () => {
		const id = await newProtocol(TEXT, "published");
		const response = await post(
			APPEND(id, "one"),
			{ markdown: "No." },
			{ key: "e" },
		);
		expect(response).toMatchObject({
			status: 409,
			body: { code: "protocol-frozen" },
		});
	});

	it("answers 404 for an unknown item", async () => {
		const id = await newProtocol(TEXT);
		const response = await post(
			APPEND(id, "missing"),
			{ markdown: "No." },
			{ key: "e" },
		);
		expect(response).toMatchObject({
			status: 404,
			body: { code: "agenda-item-not-found" },
		});
	});
});

describe("the authorship of an API write", () => {
	it("names the key that wrote a piece of the text in the attribution", async () => {
		const id = await newProtocol(TEXT);
		await post(APPEND(id, "one"), { markdown: "Keyed." }, { key: "e" });
		const attribution = await send(
			"GET",
			`/protocols/${id}/attribution`,
			undefined,
			{
				actor: BOARD,
			},
		);
		expect(attribution.status).toBe(200);
		expect(attribution.body.items).toContainEqual(
			expect.objectContaining({
				text: expect.stringContaining("Keyed."),
				author: { kind: "api", userId: null, keyId: editing },
			}),
		);
	});
});

describe("publishing over the API", () => {
	it("runs the publish for a key that holds the publish scope, at the version it names", async () => {
		const id = await newProtocol(TEXT);
		published.length = 0;
		const response = await post(
			`/protocols/${id}/publish`,
			{ version: 1 },
			{ key: "p" },
		);
		expect(response.status).toBe(200);
		expect(published).toEqual([
			{ protocolId: id, version: 1, actor: KEYS[publishing!] },
		]);
		expect(response.body).toMatchObject({ id, status: "draft" });
	});

	it("is forbidden without the publish scope, and missing for an unknown protocol", async () => {
		const id = await newProtocol(TEXT);
		published.length = 0;
		expect(
			await post(`/protocols/${id}/publish`, { version: 1 }, { key: "e" }),
		).toMatchObject({ status: 403, body: { code: "forbidden" } });
		expect(
			await post(
				`/protocols/00000000-0000-4000-8000-00000000ffff/publish`,
				{ version: 1 },
				{ key: "p" },
			),
		).toMatchObject({ status: 404 });
		expect(published).toEqual([]);
	});

	it("answers 400 for a version that is not a positive whole number", async () => {
		const id = await newProtocol(TEXT);
		for (const version of [0, 1.5, "1"]) {
			expect(
				await post(`/protocols/${id}/publish`, { version }, { key: "p" }),
			).toMatchObject({ status: 400, body: { code: "invalid-input" } });
		}
	});

	it("refuses a session user, like any write", async () => {
		const id = await newProtocol(TEXT);
		expect(
			await post(`/protocols/${id}/publish`, { version: 1 }, { actor: MEMBER }),
		).toMatchObject({ status: 401 });
	});
});

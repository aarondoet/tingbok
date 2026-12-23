/*
 * The REST API against a real database and the real policy: every core operation, the caller's
 * scopes (an API key holds exactly its scopes), what an anonymous visitor and a signed-in member see,
 * and the shared budget of anonymous visitors.
 */
import * as Y from "@y/y";
import { buildRegistry } from "@tingbok/plugin-sdk/runtime";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import {
	ALL_INTERNAL_MARKERS,
	INTERNAL_MARKERS,
	PUBLIC_MARKER,
	SOURCE_FIXTURE,
} from "../../../../tests/confidentiality/fixtures.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { redactInternal } from "#lib/syntax/access.ts";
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
import type { Actor, PermissionId } from "../permissions/types.ts";
import type { ProtocolAccessDeps } from "../protocol-access/access.ts";
import { saveCurrentVersion } from "../protocol-access/history.ts";
import {
	ANONYMOUS_REQUESTS_PER_MINUTE,
	handleApi,
	type ApiCall,
	type ApiEnv,
} from "./router.ts";
import { CORE_OPERATIONS } from "./operations.ts";
import { appendAudit } from "../audit/log.ts";
import { startStorage, stopStorage, storage } from "../storage/index.ts";

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 4);
// The front-matter schemas that the diagnostics check against are cached on the bus.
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
// Users are rows with UUID ids, as the attribution and the history name them.
const MEMBER_ID = randomUUID();
const BOARD_ID = randomUUID();
// raw-sql: the two users the fixtures act as.
await database.sql`
	INSERT INTO "user" (id, name, email, locale) VALUES
		(${MEMBER_ID}, 'Member', 'member@example.test', 'en'),
		(${BOARD_ID}, 'Board member', 'board@example.test', 'en')`;
const GROUPS: Record<string, string[]> = {
	[MEMBER_ID]: ["member"],
	[BOARD_ID]: ["member", "board"],
};

// raw-sql: the test's fixtures are written as an admin would: a meeting type with its access lists, and
// a second type nobody but admins may read.
const [type] = await database.sql`
	INSERT INTO meeting_type (name, short_name, anonymous_read) VALUES ('Board', 'BM', true) RETURNING id`;
const typeId = type!.id as string;
const [hidden] = await database.sql`
	INSERT INTO meeting_type (name, short_name, anonymous_read) VALUES ('Hidden', 'HD', false) RETURNING id`;
const hiddenTypeId = hidden!.id as string;
await database.sql`
	INSERT INTO meeting_type_access (type_id, level, group_name) VALUES
		(${typeId}, 'public', 'member'),
		(${typeId}, 'internal', 'board'),
		(${hiddenTypeId}, 'public', 'admin')`;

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
const deps: ProtocolAccessDeps = {
	database: db,
	loadPolicy: async () => policy,
	groups,
};
const store = createCollabStore({
	database: db,
	bus: { publish: noop } as never,
	jobs: { enqueue: noop } as never,
	recordAttribution,
});

const member: Actor = {
	kind: "user",
	id: MEMBER_ID,
	groups: new Set(["member"]),
};
const board: Actor = {
	kind: "user",
	id: BOARD_ID,
	groups: new Set(["member", "board"]),
};
const anonymous: Actor = { kind: "anonymous" };

/** The people directory: `anna` has left, so a mention of her is an archived reference. */
const DIRECTORY = [{ name: "anna", archived: true }];

let counter = 0;
/** A protocol with the fixture text, and with frozen copies when it is published. */
async function fixtureProtocol(
	options: { published?: boolean; type?: string; text?: string } = {},
): Promise<string> {
	counter += 1;
	const protocolType = options.type ?? typeId;
	const text = options.text ?? SOURCE_FIXTURE;
	// raw-sql: a protocol row whose frozen copies follow the publishing rules.
	const [row] = await database.sql`
		INSERT INTO protocol (slug, type_id, status, drafted_at, published_at, published_markdown, published_markdown_public, has_internal)
		VALUES (${`bm-2026-12-0${(counter % 9) + 1}-${counter}`}, ${protocolType},
			${options.published ? "published" : "draft"}, now(),
			${options.published ? "2026-12-01T10:00:00Z" : null},
			${options.published ? text : null},
			${options.published ? redactInternal(text) : null}, true)
		RETURNING id`;
	const id = row!.id as string;
	const doc = new Y.Doc();
	doc.get("source").insert(0, text);
	await store.append(id, Y.encodeStateAsUpdate(doc), { kind: "system" });
	return id;
}

type Call = {
	actor?: Actor;
	scopes?: PermissionId[];
	verifyRefuses?: boolean;
	verifyLimited?: boolean;
	locale?: string;
};

/** Runs one GET through the router. With `scopes`, the request carries an API key holding exactly them. */
async function get(path: string, call: Call = {}) {
	const url = new URL(`http://tingbok.test/api/v1${path}`);
	const headers: Record<string, string> = call.scopes
		? { authorization: "Bearer tbk_test" }
		: {};
	const request = new Request(url, { headers });
	const env: ApiEnv = {
		operations: CORE_OPERATIONS,
		deps,
		loadPolicy: async () => policy,
		verifyKey: async () => {
			if (call.verifyRefuses) return { kind: "refused" };
			if (call.verifyLimited) return { kind: "limited", retryAfterSeconds: 7 };
			return {
				kind: "accepted",
				actor: { kind: "token", id: "key", scopes: new Set(call.scopes ?? []) },
			};
		},
		limit: (rule) =>
			consumeRateLimit(rule, {
				database: db,
				clock: () => Temporal.Now.instant(),
			}),
		document: () => ({}),
		directory: async () => DIRECTORY,
		items: async () => ({ earlierOccurrences: [], knownNamespaces: [] }),
		writes: {
			appendToItem: async () => ({ anchor: "unused" }),
			publish: async () => {},
		},
	};
	const apiCall: ApiCall = {
		method: "GET",
		url,
		request,
		actor: call.actor ?? anonymous,
		ip: `198.51.100.${Math.floor(Math.random() * 250) + 1}`,
		locale: call.locale ?? "en",
		auditRequest: { ip: "198.51.100.1" },
	};
	const response = await handleApi(apiCall, env);
	const contentType = response.headers.get("content-type") ?? "";
	const body = contentType.includes("json")
		? await response.json()
		: await response.text();
	return { status: response.status, body, headers: response.headers };
}

function expectNoMarkers(text: string) {
	for (const marker of ALL_INTERNAL_MARKERS)
		expect(text, marker).not.toContain(marker);
}

describe("the meeting types", () => {
	it("lists the types the caller may read, and none for a key without the scope", async () => {
		// A visitor reads no meeting type: the policy opens only the published protocols of open types.
		const visitor = await get("/meeting-types");
		expect(visitor.status).toBe(200);
		expect(visitor.body).toEqual({ items: [] });
		const signedIn = await get("/meeting-types", { actor: member });
		expect(
			signedIn.body.items.map((item: { id: string }) => item.id),
		).toContain(typeId);
		const withScope = await get("/meeting-types", {
			scopes: ["core:meeting-type.read"],
		});
		expect(
			withScope.body.items.map((item: { id: string }) => item.id),
		).toContain(typeId);
		const withoutScope = await get("/meeting-types", {
			scopes: ["core:protocol.read"],
		});
		expect(withoutScope.body).toEqual({ items: [] });
	});
});

describe("the protocol list", () => {
	it("lists the protocols the caller may read, with filters and pages", async () => {
		const id = await fixtureProtocol();
		const all = await get("/protocols", { actor: board });
		expect(all.status).toBe(200);
		expect(all.body).toMatchObject({
			page: 1,
			pages: expect.any(Number),
			total: expect.any(Number),
		});
		expect(all.body.items.map((item: { id: string }) => item.id)).toContain(id);
		const filtered = await get(
			`/protocols?type=${typeId}&status=draft&from=2000-01-01&to=2100-01-01&page=1`,
			{ actor: board },
		);
		expect(filtered.status).toBe(200);
		expect(
			filtered.body.items.map((item: { id: string }) => item.id),
		).toContain(id);
		const beyond = await get("/protocols?page=99", { actor: board });
		expect(beyond.body.items).toEqual([]);
	});

	it("answers 400 for a filter value that does not validate", async () => {
		expect((await get("/protocols?status=nope", { actor: board })).status).toBe(
			400,
		);
		expect(
			(await get("/protocols?type=not-a-uuid", { actor: board })).status,
		).toBe(400);
		expect(
			(await get("/protocols?from=2026-13-40", { actor: board })).status,
		).toBe(400);
		expect((await get("/protocols?page=0", { actor: board })).status).toBe(400);
	});

	it("is empty for a key without the protocol scope", async () => {
		const response = await get("/protocols", {
			scopes: ["core:meeting-type.read"],
		});
		expect(response.body.items).toEqual([]);
	});
});

describe("one protocol", () => {
	it("gives its metadata to a reader and is missing to one who may not read it", async () => {
		const id = await fixtureProtocol();
		const found = await get(`/protocols/${id}`, { actor: member });
		expect(found.status).toBe(200);
		expect(found.body).toMatchObject({
			id,
			typeName: "Board",
			typeShortName: "BM",
			hasInternal: true,
		});
		expect(found.body.date).toMatch(/^2026-12-0\d$/);
		const hiddenId = await fixtureProtocol({ type: hiddenTypeId });
		expect(
			(await get(`/protocols/${hiddenId}`, { actor: member })).status,
		).toBe(404);
		expect((await get(`/protocols/${hiddenId}`)).status).toBe(401);
	});

	it("is missing for an unknown id (401 to a visitor), and a malformed id is a 400", async () => {
		const unknown = randomUUID();
		expect((await get(`/protocols/${unknown}`, { actor: board })).status).toBe(
			404,
		);
		expect((await get(`/protocols/${unknown}`)).status).toBe(401);
		expect((await get("/protocols/nope", { actor: board })).status).toBe(400);
	});

	it("is not visible to a key without the protocol scope", async () => {
		const id = await fixtureProtocol();
		expect(
			(await get(`/protocols/${id}`, { scopes: ["core:meeting-type.read"] }))
				.status,
		).toBe(404);
	});
});

describe("the protocol's text", () => {
	it("gives a visitor and a member the public version, and a board member the internal one", async () => {
		const id = await fixtureProtocol();
		const visitorDraft = await get(`/protocols/${id}/markdown`);
		expect(visitorDraft.status).toBe(401);
		const published = await fixtureProtocol({ published: true });
		const visitor = await get(`/protocols/${published}/markdown`);
		expect(visitor.status).toBe(200);
		expect(visitor.headers.get("content-type")).toBe(
			"text/markdown; charset=utf-8",
		);
		expect(visitor.body).toContain(PUBLIC_MARKER);
		expectNoMarkers(visitor.body);
		const memberText = await get(`/protocols/${id}/markdown`, {
			actor: member,
		});
		expect(memberText.status).toBe(200);
		expectNoMarkers(memberText.body);
		// Without `version` the answer is the public one (SPEC §10.7), even for a reader of the internal text.
		const boardDefault = await get(`/protocols/${id}/markdown`, {
			actor: board,
		});
		expectNoMarkers(boardDefault.body);
		const boardText = await get(`/protocols/${id}/markdown?version=internal`, {
			actor: board,
		});
		expect(boardText.status).toBe(200);
		for (const marker of Object.values(INTERNAL_MARKERS))
			expect(boardText.body).toContain(marker);
	});

	it("gives the public version when asked for it, and refuses the internal one to a reader without it", async () => {
		const id = await fixtureProtocol();
		const publicText = await get(`/protocols/${id}/markdown?version=public`, {
			actor: board,
		});
		expect(publicText.status).toBe(200);
		expectNoMarkers(publicText.body);
		const internalBoard = await get(
			`/protocols/${id}/markdown?version=internal`,
			{
				actor: member,
			},
		);
		expect(internalBoard.status).toBe(403);
		expect(internalBoard.body).toMatchObject({ code: "forbidden" });
		const visitor = await get(`/protocols/${id}/markdown?version=internal`);
		expect(visitor.status).toBe(401);
		const internalKey = await get(
			`/protocols/${id}/markdown?version=internal`,
			{ scopes: ["core:protocol.read"] },
		);
		expect(internalKey.status).toBe(403);
	});

	it("gives the internal version to a key that holds the internal scope", async () => {
		const id = await fixtureProtocol();
		const response = await get(`/protocols/${id}/markdown?version=internal`, {
			scopes: ["core:protocol.read", "core:protocol.read-internal"],
		});
		expect(response.status).toBe(200);
		expect(response.body).toContain(INTERNAL_MARKERS.heading);
	});

	it("serves the frozen public copy of a published protocol to a visitor", async () => {
		const id = await fixtureProtocol({ published: true });
		const response = await get(`/protocols/${id}/markdown`);
		expect(response.body).toContain(PUBLIC_MARKER);
		expectNoMarkers(response.body);
	});

	it("is missing for an unknown protocol, and rejects an unknown version", async () => {
		expect(
			(await get(`/protocols/${randomUUID()}/markdown`, { actor: board }))
				.status,
		).toBe(404);
		expect((await get(`/protocols/${randomUUID()}/markdown`)).status).toBe(401);
		expect(
			(
				await get(`/protocols/${randomUUID()}/markdown?version=draft`, {
					actor: board,
				})
			).status,
		).toBe(400);
	});
});

describe("the history and attribution", () => {
	it("lists the saved versions, newest first, to a reader of the history", async () => {
		const id = await fixtureProtocol();
		const empty = await get(`/protocols/${id}/history`, { actor: board });
		expect(empty.body).toEqual({ items: [] });
		await saveCurrentVersion(db, {
			protocolId: id,
			kind: "named",
			label: "First",
			createdBy: BOARD_ID,
		});
		await saveCurrentVersion(db, { protocolId: id, kind: "auto" });
		const history = await get(`/protocols/${id}/history`, { actor: board });
		expect(history.status).toBe(200);
		expect(history.body.items).toHaveLength(2);
		const [newest, oldest] = history.body.items;
		expect(newest).toMatchObject({
			kind: "auto",
			label: null,
			createdBy: null,
			restoredFromId: null,
		});
		expect(oldest).toMatchObject({
			kind: "named",
			label: "First",
			createdBy: { id: BOARD_ID, name: "Board member" },
		});
		expect(typeof oldest.createdAt).toBe("string");
	});

	it("marks text that no recorded update inserted as undated, with no known author", async () => {
		// A store that records no attribution: the text predates attribution, so its segments carry no time.
		const unrecorded = createCollabStore({
			database: db,
			bus: { publish: noop } as never,
			jobs: { enqueue: noop } as never,
			recordAttribution: noop,
		});
		const id = await fixtureProtocol();
		const doc = new Y.Doc();
		doc.get("source").insert(0, "\n\nUntracked text.\n");
		await unrecorded.append(id, Y.encodeStateAsUpdate(doc), { kind: "system" });
		const response = await get(`/protocols/${id}/attribution`, {
			actor: board,
		});
		expect(response.body.items).toContainEqual(
			expect.objectContaining({
				at: null,
				author: { kind: "unknown", userId: null, keyId: null },
			}),
		);
	});

	it("is refused to a reader without the history permission, and missing to a visitor", async () => {
		const id = await fixtureProtocol();
		expect(
			(await get(`/protocols/${id}/history`, { actor: member })).status,
		).toBe(403);
		expect((await get(`/protocols/${id}/history`)).status).toBe(401);
		expect(
			(await get(`/protocols/${randomUUID()}/history`, { actor: board }))
				.status,
		).toBe(404);
		expect(
			(
				await get(`/protocols/${id}/history`, {
					scopes: ["core:protocol.read"],
				})
			).status,
		).toBe(403);
	});

	it("tells who wrote each piece of the text, and needs the internal scope", async () => {
		const id = await fixtureProtocol();
		const doc = new Y.Doc();
		doc.get("source").insert(0, "\n\nA sentence written by a person.\n");
		await store.append(id, Y.encodeStateAsUpdate(doc), {
			kind: "user",
			userId: BOARD_ID,
		});
		const attribution = await get(`/protocols/${id}/attribution`, {
			actor: board,
		});
		expect(attribution.status).toBe(200);
		expect(attribution.body.items.length).toBeGreaterThan(0);
		expect(attribution.body.items).toContainEqual(
			expect.objectContaining({
				author: { kind: "user", userId: BOARD_ID, keyId: null },
			}),
		);
		expect(attribution.body.items).toContainEqual(
			expect.objectContaining({
				author: { kind: "system", userId: null, keyId: null },
			}),
		);
		expect(
			(await get(`/protocols/${id}/attribution`, { actor: member })).status,
		).toBe(403);
		expect((await get(`/protocols/${id}/attribution`)).status).toBe(401);
		expect(
			(await get(`/protocols/${randomUUID()}/attribution`, { actor: board }))
				.status,
		).toBe(404);
	});
});

describe("the protocol's diagnostics", () => {
	/** A marker only the internal text carries: the diagnostics of the public version must never show it. */
	const INTERNAL_IMAGE = "MARKER-internal-image-6b1d";
	const TEXT = `## Welcome

Thanks to @nobody and @anna for the input.

![](https://example.test/logo.png) <!-- lint-ignore core/image-alt reason="approved" -->

![](https://example.test/plain.png)

![](https://example.test/none.png) <!-- lint-ignore core/image-alt -->

## Salary review {internal title="Personnel"}

Ask @ghost about the matter.

![](https://example.test/${INTERNAL_IMAGE}.png)
`;
	const publicText = redactInternal(TEXT);
	/** The 1-based line of the first line of `text` that holds `needle`. */
	const lineOf = (text: string, needle: string) =>
		text.split("\n").findIndex((line) => line.includes(needle)) + 1;
	type Item = {
		ruleId: string;
		level: string;
		key: string;
		message: string;
		location: {
			startLine: number;
			endLine: number;
			offsets: { start: number; end: number };
		};
		suppressed: boolean;
		scope: string | null;
		reason: string | null;
	};
	/** The item of the image-alt rule on the line that holds `needle`. */
	const imageAlt = (items: Item[], needle: string, text: string) =>
		items.find(
			(item) =>
				item.ruleId === "core/image-alt" &&
				item.location.startLine === lineOf(text, needle),
		);

	it("lists a public reader the public version's diagnostics, with lines of the public text and no internal text", async () => {
		const id = await fixtureProtocol({ published: true, text: TEXT });
		const visitor = await get(`/protocols/${id}/diagnostics`);
		expect(visitor.status).toBe(200);
		const items: Item[] = visitor.body.items;
		expect(JSON.stringify(visitor.body)).not.toContain(INTERNAL_IMAGE);
		expect(JSON.stringify(visitor.body)).not.toContain("Personnel");
		expect(JSON.stringify(visitor.body)).not.toContain("ghost");
		expect(imageAlt(items, "plain.png", publicText)).toMatchObject({
			level: "warn",
			suppressed: false,
		});
		// The directory's rules are left out for a reader of the public text.
		const ruleIds = items.map((item) => item.ruleId);
		expect(ruleIds).not.toContain("core/unresolved-mention");
		expect(ruleIds).not.toContain("core/archived-reference");
	});

	it("gives the internal version to a reader who may read it, with the directory's rules, and refuses it to the rest", async () => {
		const id = await fixtureProtocol({ text: TEXT });
		const boardDefault = await get(`/protocols/${id}/diagnostics`, {
			actor: board,
		});
		expect(boardDefault.status).toBe(200);
		// The default is the public version, which the board reads too.
		expect(boardDefault.body.items.map((i: Item) => i.ruleId)).not.toContain(
			"core/unresolved-mention",
		);
		const internalBoard = await get(
			`/protocols/${id}/diagnostics?version=internal`,
			{ actor: board },
		);
		expect(internalBoard.status).toBe(200);
		const items: Item[] = internalBoard.body.items;
		// Both unknown handles are reported: the public paragraph's and the internal one's.
		const unresolved = items
			.filter((item) => item.ruleId === "core/unresolved-mention")
			.map((item) => item.location.startLine);
		expect(unresolved).toEqual([
			lineOf(TEXT, "@nobody"),
			lineOf(TEXT, "@ghost"),
		]);
		expect(
			items.find((item) => item.ruleId === "core/archived-reference")?.location
				.startLine,
		).toBe(lineOf(TEXT, "@anna"));
		expect(imageAlt(items, INTERNAL_IMAGE, TEXT)).toBeDefined();
		// Refused without the internal read: a member, and a key that holds only the protocol scope.
		const memberInternal = await get(
			`/protocols/${id}/diagnostics?version=internal`,
			{
				actor: member,
			},
		);
		expect(memberInternal.status).toBe(403);
		expect(JSON.stringify(memberInternal.body)).not.toContain(INTERNAL_IMAGE);
		const scoped = await get(`/protocols/${id}/diagnostics?version=internal`, {
			scopes: ["core:protocol.read"],
		});
		expect(scoped.status).toBe(403);
		const withInternal = await get(
			`/protocols/${id}/diagnostics?version=internal`,
			{ scopes: ["core:protocol.read", "core:protocol.read-internal"] },
		);
		expect(withInternal.status).toBe(200);
	});

	it("says which diagnostics a suppression ignores, its scope and its reason, and keeps them listed", async () => {
		const id = await fixtureProtocol({ published: true, text: TEXT });
		const { body } = await get(`/protocols/${id}/diagnostics`);
		const items: Item[] = body.items;
		expect(imageAlt(items, "logo.png", publicText)).toMatchObject({
			suppressed: true,
			scope: "instance",
			reason: "approved",
		});
		expect(imageAlt(items, "none.png", publicText)).toMatchObject({
			suppressed: true,
			scope: "instance",
			reason: null,
		});
		expect(imageAlt(items, "plain.png", publicText)).toMatchObject({
			suppressed: false,
			scope: null,
			reason: null,
		});
	});

	it("gives each message in the requester's language and its key", async () => {
		const id = await fixtureProtocol({ published: true, text: TEXT });
		const english = await get(`/protocols/${id}/diagnostics`);
		const german = await get(`/protocols/${id}/diagnostics`, { locale: "de" });
		const en = imageAlt(english.body.items, "plain.png", publicText)!;
		const de = imageAlt(german.body.items, "plain.png", publicText)!;
		expect(de.key).toBe(en.key);
		expect(en.message).not.toBe("");
		expect(de.message).not.toBe(en.message);
	});

	it("is missing for an unknown protocol, and a visitor is told to sign in for a draft", async () => {
		expect(
			(await get(`/protocols/${randomUUID()}/diagnostics`, { actor: board }))
				.status,
		).toBe(404);
		const draft = await fixtureProtocol({ text: TEXT });
		expect((await get(`/protocols/${draft}/diagnostics`)).status).toBe(401);
	});
});

describe("API keys and the budget of visitors", () => {
	it("answers 401 for a refused key and 429 for a limited one", async () => {
		expect(
			(await get("/meeting-types", { scopes: [], verifyRefuses: true })).status,
		).toBe(401);
		const limited = await get("/meeting-types", {
			scopes: [],
			verifyLimited: true,
		});
		expect(limited.status).toBe(429);
		expect(limited.headers.get("retry-after")).toBe("7");
	});

	it("spends a visitor's budget from one address until it is used up", async () => {
		const url = new URL("http://tingbok.test/api/v1/meeting-types");
		const env: ApiEnv = {
			operations: CORE_OPERATIONS,
			deps,
			loadPolicy: async () => policy,
			verifyKey: async () => ({ kind: "refused" }),
			limit: (rule) =>
				consumeRateLimit(rule, {
					database: db,
					clock: () => Temporal.Now.instant(),
				}),
			document: () => ({}),
			directory: async () => DIRECTORY,
			items: async () => ({ earlierOccurrences: [], knownNamespaces: [] }),
			writes: {
				appendToItem: async () => ({ anchor: "unused" }),
				publish: async () => {},
			},
		};
		const ip = `203.0.113.${Math.floor(Math.random() * 250) + 1}`;
		const send = () =>
			handleApi(
				{
					method: "GET",
					url,
					request: new Request(url),
					actor: anonymous,
					ip,
					locale: "en",
					auditRequest: { ip },
				},
				env,
			);
		for (let i = 0; i < ANONYMOUS_REQUESTS_PER_MINUTE; i++) {
			expect((await send()).status).toBe(200);
		}
		const over = await send();
		expect(over.status).toBe(429);
		expect(Number(over.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
	});
});

describe("the agenda and the attachments", () => {
	/** A committed attachment file, named by the test's own key. */
	async function storedFile(): Promise<string> {
		// raw-sql: a committed attachment file for the listing tests.
		const [row] = await database.sql`
			INSERT INTO stored_file (storage_key, state, size, sha256, mime, kind, delete_after)
			VALUES (${`files/api-${randomUUID()}`}, 'committed', 1234, ${"0".repeat(64)}, 'application/pdf', 'attachment', now())
			RETURNING id`;
		return row!.id as string;
	}

	it("lists the public agenda in order to a visitor, leaving out an internal item and its heading", async () => {
		const published = await fixtureProtocol({ published: true });
		const visitor = await get(`/protocols/${published}/agenda`);
		expect(visitor.status).toBe(200);
		expect(visitor.body.items).toEqual([
			{
				position: 0,
				anchor: expect.any(String),
				title: "Welcome",
				internal: false,
			},
			{
				position: 1,
				anchor: expect.any(String),
				title: "Complaints",
				internal: false,
			},
		]);
		const body = JSON.stringify(visitor.body);
		expect(body).not.toContain("Salary review");
		expect(body).not.toContain("Personnel matter");
		expectNoMarkers(body);
	});

	it("gives the internal version to a reader of it, and refuses it to a reader without it", async () => {
		const id = await fixtureProtocol();
		const board_ = await get(`/protocols/${id}/agenda?version=internal`, {
			actor: board,
		});
		expect(board_.status).toBe(200);
		expect(
			board_.body.items.map((item: { title: string }) => item.title),
		).toEqual(["Welcome", "Personnel matter", "Complaints"]);
		expect(
			(await get(`/protocols/${id}/agenda?version=internal`, { actor: member }))
				.status,
		).toBe(403);
		expect(
			(await get(`/protocols/${id}/agenda`, { actor: member })).status,
		).toBe(200);
	});

	it("is missing for an unknown protocol and for a key without the protocol scope, and a visitor is told to sign in for a draft", async () => {
		const id = await fixtureProtocol();
		expect(
			(await get(`/protocols/${randomUUID()}/agenda`, { actor: board })).status,
		).toBe(404);
		expect((await get(`/protocols/${id}/agenda`)).status).toBe(401);
		expect(
			(
				await get(`/protocols/${id}/agenda`, {
					scopes: ["core:meeting-type.read"],
				})
			).status,
		).toBe(404);
	});

	it("lists the attachments a reader may see: an internal one only to a reader of the internal text", async () => {
		const id = await fixtureProtocol({ published: true });
		const suffix = randomUUID().slice(0, 8);
		await database.sql`
			INSERT INTO protocol_attachment (protocol_id, name, access, file_id) VALUES
				(${id}, ${`Public-${suffix}.pdf`}, 'public', ${await storedFile()}),
				(${id}, ${`Internal-${suffix}.pdf`}, 'internal', ${await storedFile()})`;
		const names = (body: { items: { name: string }[] }) =>
			body.items.map((item) => item.name);
		const visitor = await get(`/protocols/${id}/attachments`);
		expect(visitor.status).toBe(200);
		expect(names(visitor.body)).toEqual([`Public-${suffix}.pdf`]);
		expect(visitor.body.items[0]).toEqual({
			id: expect.any(String),
			name: `Public-${suffix}.pdf`,
			access: "public",
			mime: "application/pdf",
			size: 1234,
		});
		expect(
			names(
				(await get(`/protocols/${id}/attachments`, { actor: member })).body,
			),
		).toEqual([`Public-${suffix}.pdf`]);
		expect(
			names((await get(`/protocols/${id}/attachments`, { actor: board })).body),
		).toEqual([`Internal-${suffix}.pdf`, `Public-${suffix}.pdf`]);
	});

	it("is missing for an unknown protocol and for a key without the protocol scope", async () => {
		const id = await fixtureProtocol({ published: true });
		expect(
			(await get(`/protocols/${randomUUID()}/attachments`, { actor: board }))
				.status,
		).toBe(404);
		expect(
			(
				await get(`/protocols/${id}/attachments`, {
					scopes: ["core:meeting-type.read"],
				})
			).status,
		).toBe(404);
	});
});

describe("the audit log and the attachment files", () => {
	const ADMIN_ID = randomUUID();
	const admin: Actor = {
		kind: "user",
		id: ADMIN_ID,
		groups: new Set(["admin"]),
	};

	beforeAll(async () => {
		await startStorage(config, { log: silent as never });
	});
	afterAll(() => {
		stopStorage();
	});

	/** A committed file with bytes in storage, and its id. */
	async function filed(bytes: string, mime: string): Promise<string> {
		const key = `files/api-download-${randomUUID()}`;
		await storage().put(key, new TextEncoder().encode(bytes), { mime });
		// raw-sql: a committed attachment file whose bytes the test has stored.
		const [row] = await database.sql`
			INSERT INTO stored_file (storage_key, state, size, sha256, mime, kind, delete_after)
			VALUES (${key}, 'committed', ${bytes.length}, ${"0".repeat(64)}, ${mime}, 'attachment', now())
			RETURNING id`;
		return row!.id as string;
	}

	/** An attachment row of a protocol, and its id. */
	async function attach(
		protocolId: string,
		name: string,
		access: "public" | "internal",
		fileId: string,
	): Promise<string> {
		// raw-sql: an attachment row for the download tests (the upload path is tested elsewhere).
		const [row] = await database.sql`
			INSERT INTO protocol_attachment (protocol_id, name, access, file_id)
			VALUES (${protocolId}, ${name}, ${access}, ${fileId})
			RETURNING id`;
		return row!.id as string;
	}

	it("gives a public file to a visitor with the download headers, and an internal one only to a reader of internal text", async () => {
		const id = await fixtureProtocol({ published: true });
		const publicFile = await attach(
			id,
			"Minutes.pdf",
			"public",
			await filed("%PDF-public", "application/pdf"),
		);
		const internalFile = await attach(
			id,
			"Salaries.pdf",
			"internal",
			await filed("%PDF-internal", "application/pdf"),
		);

		const visitor = await get(`/protocols/${id}/attachments/${publicFile}`);
		expect(visitor.status).toBe(200);
		expect(visitor.body).toBe("%PDF-public");
		expect(visitor.headers.get("content-type")).toBe("application/pdf");
		expect(visitor.headers.get("content-length")).toBe("11");
		expect(visitor.headers.get("content-disposition")).toMatch(/^attachment;/);
		expect(visitor.headers.get("x-content-type-options")).toBe("nosniff");
		expect(visitor.headers.get("content-security-policy")).toBe(
			"sandbox; default-src 'none'",
		);
		expect(visitor.headers.get("cache-control")).toBe("private, no-cache");
		expect(visitor.headers.get("etag")).toMatch(/^"[0-9a-f]+"$/);

		// A visitor is told to sign in for what it may not see, as for a missing one.
		const hidden = await get(`/protocols/${id}/attachments/${internalFile}`);
		expect(hidden.status).toBe(401);
		expect(hidden.body).not.toContain("%PDF-internal");
		expect(
			(
				await get(`/protocols/${id}/attachments/${internalFile}`, {
					actor: member,
				})
			).status,
		).toBe(404);

		const reader = await get(`/protocols/${id}/attachments/${internalFile}`, {
			actor: board,
		});
		expect(reader.status).toBe(200);
		expect(reader.body).toBe("%PDF-internal");
	});

	it("answers a protocol as a ZIP, the internal version only to a reader of internal text", async () => {
		const id = await fixtureProtocol({ published: true });
		const visitor = await get(`/protocols/${id}/export.zip`);
		expect(visitor.status).toBe(200);
		expect(visitor.headers.get("content-type")).toBe("application/zip");
		expect(visitor.headers.get("content-disposition")).toMatch(
			/^attachment;.*\.zip/,
		);
		// Written while it is sent: neither its length nor its digest is known.
		expect(visitor.headers.has("content-length")).toBe(false);
		expect(visitor.headers.has("etag")).toBe(false);
		expect(
			(
				await get(`/protocols/${id}/export.zip?version=internal`, {
					actor: member,
				})
			).status,
		).toBe(403);
		const internal = await get(`/protocols/${id}/export.zip?version=internal`, {
			actor: board,
		});
		expect(internal.status).toBe(200);
		expect(internal.headers.get("content-disposition")).toContain(
			"-internal.zip",
		);
		expect(
			(await get(`/protocols/${randomUUID()}/export.zip`, { actor: board }))
				.status,
		).toBe(404);
	});

	it("answers a raster image inline and a missing file as a missing attachment", async () => {
		const id = await fixtureProtocol({ published: true });
		const image = await attach(
			id,
			"Photo.png",
			"public",
			await filed("PNG-bytes", "image/png"),
		);
		const inline = await get(`/protocols/${id}/attachments/${image}`);
		expect(inline.headers.get("content-disposition")).toMatch(/^inline;/);

		// raw-sql: a file row whose bytes are not in storage (the file is gone).
		const [gone] = await database.sql`
			INSERT INTO stored_file (storage_key, state, size, sha256, mime, kind, delete_after)
			VALUES (${`files/api-gone-${randomUUID()}`}, 'committed', 4, ${"0".repeat(64)}, 'application/pdf', 'attachment', now())
			RETURNING id`;
		const lost = await attach(id, "Gone.pdf", "public", gone!.id as string);
		// Signed in as a board member, so that a missing one is a 404 and not a sign-in request.
		expect(
			(await get(`/protocols/${id}/attachments/${lost}`, { actor: board }))
				.status,
		).toBe(404);
		expect(
			(
				await get(`/protocols/${id}/attachments/${randomUUID()}`, {
					actor: board,
				})
			).status,
		).toBe(404);
		expect(
			(
				await get(`/protocols/${randomUUID()}/attachments/${image}`, {
					actor: board,
				})
			).status,
		).toBe(404);
		// raw-sql: an attachment whose file is still pending is not served.
		const [pending] = await database.sql`
			INSERT INTO stored_file (storage_key, state, mime, kind, delete_after)
			VALUES (${`files/api-pending-${randomUUID()}`}, 'pending', 'application/pdf', 'attachment', now())
			RETURNING id`;
		const unfinished = await attach(
			id,
			"Pending.pdf",
			"public",
			pending!.id as string,
		);
		expect(
			(
				await get(`/protocols/${id}/attachments/${unfinished}`, {
					actor: board,
				})
			).status,
		).toBe(404);
		expect(
			(
				await get(`/protocols/${id}/attachments/${image}`, {
					scopes: ["core:meeting-type.read"],
				})
			).status,
		).toBe(404);
	});

	it("fails the request, and does not answer as missing, when storage fails for another reason", async () => {
		const id = await fixtureProtocol({ published: true });
		const file = await attach(
			id,
			"Broken.pdf",
			"public",
			await filed("%PDF-broken", "application/pdf"),
		);
		const failing = vi
			.spyOn(storage(), "get")
			.mockRejectedValueOnce(new Error("the disk is gone"));
		await expect(get(`/protocols/${id}/attachments/${file}`)).rejects.toThrow(
			"the disk is gone",
		);
		failing.mockRestore();
	});

	it("lists the audit log to an admin, newest first, a page at a time, and refuses it to everyone else", async () => {
		const action = `core:test.paging-${randomUUID().slice(0, 8)}`;
		const ids: string[] = [];
		for (let i = 0; i < 52; i++) {
			const written = await appendAudit(db, {
				action,
				actor: { kind: "system" },
			});
			ids.push(written.id);
		}
		const first = await get(`/audit?action=${action}`, { actor: admin });
		expect(first.status).toBe(200);
		expect(first.body.items).toHaveLength(50);
		expect(first.body.items[0]).toEqual({
			id: expect.any(String),
			seq: expect.any(Number),
			at: expect.any(String),
			actorKind: "system",
			actorId: null,
			action,
			targetKind: null,
			targetId: null,
		});
		const seqs = first.body.items.map((item: { seq: number }) => item.seq);
		expect(seqs).toEqual([...seqs].sort((a, b) => b - a));
		expect(first.body.next).not.toBeNull();

		const second = await get(
			`/audit?action=${action}&before=${first.body.next}`,
			{ actor: admin },
		);
		expect(second.status).toBe(200);
		expect(second.body.items).toHaveLength(2);
		expect(second.body.next).toBeNull();
		const all = [...first.body.items, ...second.body.items].map(
			(item: { id: string }) => item.id,
		);
		expect(new Set(all)).toEqual(new Set(ids));

		expect(
			(await get(`/audit?action=${action}`, { actor: member })).status,
		).toBe(403);
		expect(
			(await get(`/audit?action=${action}`, { actor: board })).status,
		).toBe(403);
		expect((await get(`/audit?action=${action}`)).status).toBe(401);
		// A key holds the audit scope only when an admin granted it (creating a key needs token.manage).
		const keyed = await get(`/audit?action=${action}`, {
			scopes: ["core:audit.read"],
		});
		expect(keyed.status).toBe(200);
		expect(keyed.body.items).toHaveLength(50);
		expect((await get("/audit?from=not-a-day", { actor: admin })).status).toBe(
			400,
		);
	});
});

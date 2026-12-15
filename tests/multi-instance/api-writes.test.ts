import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readSyncMessage } from "@y/protocols/sync";
import * as Y from "@y/y";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import {
	defaultOptions,
	type RunningMockOidc,
	startMockOidc,
} from "@tingbok/mock-oidc";
import { afterAll, afterEach, expect, it } from "vitest";
import WebSocket from "ws";
import {
	FRAME_ACK,
	FRAME_SYNC,
	step1Frame,
	updateFrame,
} from "#lib/server/collab/wire.ts";
import {
	generateSecret,
	hashSecret,
	startOf,
} from "#lib/server/api-keys/keys.ts";
import { useTestDatabase } from "../helpers/postgres.ts";
import { type Instance, startInstances, until } from "./harness.ts";
import { mockUser, PUBLIC_URL, signIn } from "./session.ts";

/*
 * An API write on one instance reaches the open editors of every instance: a key appends to an agenda
 * item through instance A while an editor on instance B (and one on A) sees the text live, and the
 * text is attributed to the key. A write to a published protocol is refused on every instance.
 */
const database = await useTestDatabase();
const mock: RunningMockOidc = await startMockOidc(
	{
		...defaultOptions({}),
		keyFile: join(mkdtempSync(join(tmpdir(), "mock-oidc-")), "key.pem"),
	},
	{ port: 0, host: "127.0.0.1" },
);
afterAll(() => mock.close());
mock.mock.options.issuer = mock.url;
const [a, b] = (await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: mock.url,
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
	ADDRESS_HEADER: "X-Forwarded-For",
	BUS_HEARTBEAT_INTERVAL_SECONDS: "1",
	BUS_HEARTBEAT_TIMEOUT_SECONDS: "3",
})) as [Instance, Instance];

const REMOTE = "remote";

// raw-sql: one meeting type for the test; its access lists are granted per test through an instance.
const [meetingType] = await database.sql`
	INSERT INTO meeting_type (name, short_name) VALUES ('Writes', 'WR') RETURNING id`;
const typeId = meetingType!.id as string;

/** A protocol of the shared type, a draft; its id is the room's id on the collaboration path. */
async function newProtocol(): Promise<string> {
	const [protocol] = await database.sql`
		INSERT INTO protocol (slug, type_id, status, drafted_at)
		VALUES (${`writes-${randomUUID().slice(0, 8)}-2026-12-15`}, ${typeId}, 'draft', now())
		RETURNING id`;
	return protocol!.id as string;
}

/** Replaces the groups of one access level of the shared type, through instance `instance`. */
async function grant(instance: Instance, level: string, groups: string[]) {
	const response = await fetch(
		`${instance.url}/test/access?${new URLSearchParams({ type: typeId, level, groups: groups.join(",") })}`,
	);
	expect(response.status).toBe(200);
}

/** A group name no other test uses. */
const group = (name: string) => `${name}-${randomUUID().slice(0, 8)}`;

/**
 * A system API key with the given scopes, stored as an administrator's creation stores it: its hash and
 * its start. Resolves with the bearer secret and the key's id.
 */
async function apiKey(
	scopes: string[],
): Promise<{ secret: string; id: string }> {
	const secret = generateSecret();
	const [row] = await database.sql`
		INSERT INTO api_key (name, start, key_hash, scopes)
		VALUES (${`key ${randomUUID().slice(0, 8)}`}, ${startOf(secret)}, ${await hashSecret(secret)}, ${scopes}::text[])
		RETURNING id`;
	return { secret, id: row!.id as string };
}

/** A user at the mock provider, signed in on instance A; `cookie` is the session for WebSockets. */
async function person(name: string, groups: string[]) {
	const id = `mi-${randomUUID()}`;
	const email = `${id}@example.org`;
	mockUser(mock, id, { name, email, groups });
	const address = `198.51.${Math.floor(Math.random() * 256)}.${1 + Math.floor(Math.random() * 254)}`;
	const cookies = await signIn(mock, id, a, a, address);
	return { id, name, email, cookie: cookies.header() };
}

/** A client: a Yjs document kept in step with the room. */
type Client = { socket: WebSocket; doc: Y.Doc; acks: number[] };
const clients: Client[] = [];

afterEach(() => {
	for (const client of clients.splice(0)) client.socket.terminate();
});

const textOf = (client: Client) => client.doc.get("source").toString();

/** Connects to the collaboration path of a protocol on `instance`, once it admits the user. */
async function admit(
	instance: Instance,
	protocolId: string,
	cookie: string,
): Promise<Client> {
	let client: Client | undefined;
	await until(
		() =>
			new Promise<boolean>((resolve) => {
				const socket = new WebSocket(
					`${instance.url.replace(/^http/, "ws")}/collab/${protocolId}`,
					{ headers: { origin: PUBLIC_URL, cookie } },
				);
				const doc = new Y.Doc();
				const found: Client = { socket, doc, acks: [] };
				clients.push(found);
				doc.on("update", (update: Uint8Array, origin: unknown) => {
					if (origin !== REMOTE) socket.send(updateFrame(update));
				});
				socket.on("message", (data) => receive(found, data as Buffer));
				socket.on("open", () => {
					socket.send(step1Frame(doc));
					client = found;
					resolve(true);
				});
				socket.on("unexpected-response", () => resolve(false));
				socket.on("error", () => resolve(false));
			}),
	);
	return client!;
}

/** Like a standard Yjs client: answers the server's state vector, applies what it sends. */
function receive(client: Client, data: Buffer): void {
	const decoder = decoding.createDecoder(new Uint8Array(data));
	const type = decoding.readVarUint(decoder);
	if (type === FRAME_SYNC) {
		const reply = encoding.createEncoder();
		encoding.writeVarUint(reply, FRAME_SYNC);
		readSyncMessage(decoder, reply, client.doc, REMOTE);
		if (encoding.length(reply) > 1) {
			client.socket.send(encoding.toUint8Array(reply));
		}
	} else if (type === FRAME_ACK) {
		client.acks.push(decoding.readVarUint(decoder));
	}
}

/** Types at the end of a client's text and waits for the server to acknowledge the update. */
async function type(client: Client, typed: string): Promise<void> {
	const before = client.acks.length;
	const text = client.doc.get("source");
	client.doc.transact(() => text.insert(text.length, typed));
	await until(() => client.acks.length > before);
}

/** Appends Markdown to an agenda item through the API of `instance`. */
async function append(
	instance: Instance,
	protocolId: string,
	anchor: string,
	markdown: string,
	secret: string,
): Promise<Response> {
	return fetch(
		`${instance.url}/api/v1/protocols/${protocolId}/agenda/${anchor}/append`,
		{
			method: "POST",
			headers: {
				authorization: `Bearer ${secret}`,
				"content-type": "application/json",
				"x-forwarded-for": `198.51.100.${1 + Math.floor(Math.random() * 254)}`,
			},
			body: JSON.stringify({ markdown }),
		},
	);
}

it("shows an API write live in the open editors of every instance, attributed to the key", async () => {
	const protocolId = await newProtocol();
	const editors = group("editors");
	await grant(a, "editorial", [editors]);
	const editor = await person("Ed Editor", [editors]);
	const key = await apiKey(["core:protocol.edit"]);

	const editorOnA = await admit(a, protocolId, editor.cookie);
	const editorOnB = await admit(b, protocolId, editor.cookie);
	await type(editorOnA, "## One\n\nAlpha.\n");
	await until(() => textOf(editorOnB) === "## One\n\nAlpha.\n");

	const response = await append(
		b,
		protocolId,
		"one",
		"Added by the API.",
		key.secret,
	);
	expect(response.status).toBe(200);
	expect(await response.json()).toEqual({ anchor: "one" });

	const expected = "## One\n\nAlpha.\n\nAdded by the API.\n";
	await until(() => textOf(editorOnA) === expected);
	await until(() => textOf(editorOnB) === expected);

	const [row] = await database.sql`
		SELECT actor_kind, api_key_id, user_id FROM document_update
		WHERE protocol_id = ${protocolId} ORDER BY id DESC LIMIT 1`;
	expect(row).toMatchObject({
		actor_kind: "api",
		api_key_id: key.id,
		user_id: null,
	});
}, 60_000);

it("refuses a write to a published protocol on every instance, and the text stays as it was", async () => {
	const protocolId = await newProtocol();
	const editors = group("editors");
	await grant(a, "editorial", [editors]);
	const editor = await person("Ed Editor", [editors]);
	const key = await apiKey(["core:protocol.edit"]);
	const editorOnA = await admit(a, protocolId, editor.cookie);
	await type(editorOnA, "## One\n\nFrozen.\n");

	// raw-sql: publishing freezes the text; the status is what the write checks.
	await database.sql`
		UPDATE protocol SET status = 'published', published_at = now(),
			published_markdown = '## One

Frozen.
', published_markdown_public = '## One

Frozen.
'
		WHERE id = ${protocolId}`;
	for (const instance of [a, b]) {
		const response = await append(
			instance,
			protocolId,
			"one",
			"Too late.",
			key.secret,
		);
		expect(response.status).toBe(409);
		expect(await response.json()).toMatchObject({ code: "protocol-frozen" });
	}
	const [row] = await database.sql`
		SELECT count(*)::int AS n FROM document_update
		WHERE protocol_id = ${protocolId} AND api_key_id = ${key.id}`;
	expect(row!.n).toBe(0);
}, 60_000);

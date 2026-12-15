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
	FRAME_ERROR,
	FRAME_SYNC,
	step1Frame,
	updateFrame,
} from "#lib/server/collab/wire.ts";
import { useTestDatabase } from "../helpers/postgres.ts";
import { type Instance, startInstances, until } from "./harness.ts";
import { mockUser, PUBLIC_URL, signIn } from "./session.ts";

/*
 * The agenda lock on two instances, through real WebSockets. The check runs on whichever instance
 * receives an update, against the one authoritative log, so a structural change is refused whichever
 * instance the editor is connected to. Each test creates its own protocol and its own groups.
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
	GROUPS_REFRESH_INTERVAL_SECONDS: "15",
	GROUPS_MAX_AGE_SECONDS: "30",
	ADDRESS_HEADER: "X-Forwarded-For",
	BUS_HEARTBEAT_INTERVAL_SECONDS: "1",
	BUS_HEARTBEAT_TIMEOUT_SECONDS: "3",
})) as [Instance, Instance];

const REMOTE = "remote";
/** The shared text of a protocol: the name the server reads for the agenda outline. */
const SOURCE = "source";

// raw-sql: one meeting type for every test; the groups of each test are its own.
const [meetingType] = await database.sql`
	INSERT INTO meeting_type (name, short_name) VALUES ('Lock', 'LK') RETURNING id`;
const typeId = meetingType!.id as string;

/** A planned protocol of the shared type; its id is the room's id on the collaboration path. */
async function newProtocol(): Promise<string> {
	const [protocol] = await database.sql`
		INSERT INTO protocol (slug, type_id)
		VALUES (${`lock-${randomUUID().slice(0, 8)}-2026-12-14`}, ${typeId})
		RETURNING id`;
	return protocol!.id as string;
}

/** Locks the agenda of a protocol, as the rule action `core/lock-agenda` does. */
async function lockAgenda(protocolId: string): Promise<void> {
	// raw-sql: the rule action sets the column in its own transaction; the test sets it directly.
	await database.sql`UPDATE protocol SET agenda_locked_at = now() WHERE id = ${protocolId}`;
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

/** A user at the mock provider, signed in on instance A; `cookie` is the session for WebSockets. */
async function person(name: string, groups: string[]) {
	const id = `lock-${randomUUID()}`;
	const email = `${id}@example.org`;
	mockUser(mock, id, { name, email, groups });
	const address = `198.51.${Math.floor(Math.random() * 256)}.${1 + Math.floor(Math.random() * 254)}`;
	const cookies = await signIn(mock, id, a, a, address);
	return { id, name, email, cookie: cookies.header() };
}

/** A client: a Yjs document kept in step with the room, and the frames the server sent. */
type Client = {
	socket: WebSocket;
	doc: Y.Doc;
	acks: number[];
	errors: string[];
};
const clients: Client[] = [];

afterEach(() => {
	for (const client of clients.splice(0)) client.socket.terminate();
});

const sourceOf = (client: Client) => client.doc.get(SOURCE).toString();

/** The collaboration path of a protocol on `instance`; resolves with the client, or the refusal's status. */
function connect(
	instance: Instance,
	protocolId: string,
	cookie: string,
): Promise<Client | number> {
	return new Promise((resolve) => {
		const socket = new WebSocket(
			`${instance.url.replace(/^http/, "ws")}/collab/${protocolId}`,
			{ headers: { origin: PUBLIC_URL, cookie } },
		);
		const doc = new Y.Doc();
		const client: Client = { socket, doc, acks: [], errors: [] };
		clients.push(client);
		// Local edits go to the server; updates from the server are applied with the remote origin.
		doc.on("update", (update: Uint8Array, origin: unknown) => {
			if (origin !== REMOTE) socket.send(updateFrame(update));
		});
		socket.on("message", (data) => receive(client, data as Buffer));
		socket.on("open", () => {
			socket.send(step1Frame(doc));
			resolve(client);
		});
		socket.on("unexpected-response", (_request, response) => {
			resolve(response.statusCode ?? 0);
		});
		socket.on("error", () => undefined);
	});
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
	} else if (type === FRAME_ERROR) {
		client.errors.push(decoding.readVarString(decoder));
	}
}

/** Connects once `instance` admits the user: a grant made on the other instance reaches this one a moment later. */
async function admit(
	instance: Instance,
	protocolId: string,
	cookie: string,
): Promise<Client> {
	let client: Client | undefined;
	await until(async () => {
		const result = await connect(instance, protocolId, cookie);
		if (typeof result === "number") return false;
		client = result;
		return true;
	});
	return client!;
}

/** Applies an edit to the client's agenda text and waits until the server has answered it. */
async function edit(
	client: Client,
	change: (text: Y.Node) => void,
): Promise<"acknowledged" | "refused"> {
	const acks = client.acks.length;
	const errors = client.errors.length;
	client.doc.transact(() => change(client.doc.get(SOURCE) as Y.Node));
	await until(() => client.acks.length > acks || client.errors.length > errors);
	return client.acks.length > acks ? "acknowledged" : "refused";
}

/** A fresh connection's view: the server's text, once the handshake has delivered it. */
async function serverTextAfterHandshake(
	instance: Instance,
	protocolId: string,
	cookie: string,
): Promise<string> {
	const client = await admit(instance, protocolId, cookie);
	// The handshake sends the stored text; wait until the client has applied it.
	await until(() => client.doc.get(SOURCE).toString().length > 0);
	const text = sourceOf(client);
	client.socket.terminate();
	return text;
}

const TEXT = "## One\n\nbody\n\n## Two\n\nmore\n";

it("refuses an outline change from an editor on either instance once the agenda is locked, and keeps content edits", async () => {
	const protocolId = await newProtocol();
	const editors = group("editors");
	await grant(a, "editorial", [editors]);
	const editor = await person("Ed Editor", [editors]);

	// The editor writes the agenda before the lock.
	const editorOnA = await admit(a, protocolId, editor.cookie);
	expect(await edit(editorOnA, (text) => text.insert(0, TEXT))).toBe(
		"acknowledged",
	);
	await lockAgenda(protocolId);

	const editorOnB = await admit(b, protocolId, editor.cookie);
	await until(() => sourceOf(editorOnB) === TEXT);

	// A new heading is an outline change: refused, and the server keeps the locked agenda.
	expect(await edit(editorOnB, (text) => text.insert(0, "## Zero\n\n"))).toBe(
		"refused",
	);
	expect(editorOnB.errors).toEqual(["agenda-locked"]);
	expect(editorOnB.socket.readyState).toBe(WebSocket.OPEN);
	expect(await serverTextAfterHandshake(a, protocolId, editor.cookie)).toBe(
		TEXT,
	);

	// A change to the content of an item is not structure: it is stored and reaches the other instance.
	expect(
		await edit(editorOnA, (text) => text.insert(TEXT.indexOf("more"), "even ")),
	).toBe("acknowledged");
	await until(() => sourceOf(editorOnB).includes("even more"));
}, 60_000);

it("lets a user with the override restructure a locked agenda, and records the change", async () => {
	const protocolId = await newProtocol();
	const editors = group("editors");
	const overrides = group("overrides");
	await grant(a, "editorial", [editors]);
	await grant(a, "manage", [overrides]);
	const editor = await person("Ed Editor", [editors]);
	const chair = await person("Chris Chair", [editors, overrides]);

	const writer = await admit(a, protocolId, editor.cookie);
	expect(await edit(writer, (text) => text.insert(0, TEXT))).toBe(
		"acknowledged",
	);
	await lockAgenda(protocolId);

	const chairOnB = await admit(b, protocolId, chair.cookie);
	await until(() => sourceOf(chairOnB) === TEXT);
	expect(await edit(chairOnB, (text) => text.insert(0, "## Zero\n\n"))).toBe(
		"acknowledged",
	);

	// The other editor on instance A receives the restructured agenda.
	await until(() => sourceOf(writer).startsWith("## Zero\n\n## One"));
	expect(writer.errors).toEqual([]);
}, 60_000);

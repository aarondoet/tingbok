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
	CLOSE,
	FRAME_ACK,
	FRAME_ERROR,
	FRAME_SYNC,
	step1Frame,
	updateFrame,
} from "#lib/server/collab/wire.ts";
import { COLLAB_LIMITS } from "#lib/server/collab/limits.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { useTestDatabase } from "../helpers/postgres.ts";
import {
	type Instance,
	kill,
	restart,
	startInstances,
	until,
} from "./harness.ts";
import { mockUser, PUBLIC_URL, signIn } from "./session.ts";

/*
 * The collaboration server on two instances, through real WebSockets. Each test creates its own
 * protocol and its own groups, so the access grants of one test never reach another.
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
	// Groups are checked at every heartbeat (10 s) once the snapshot is older than 5 s, so a
	// removal is seen within the 15-second interval; the session ends 30 s after the last refresh.
	GROUPS_REFRESH_INTERVAL_SECONDS: "15",
	GROUPS_MAX_AGE_SECONDS: "30",
	ADDRESS_HEADER: "X-Forwarded-For",
	BUS_HEARTBEAT_INTERVAL_SECONDS: "1",
	BUS_HEARTBEAT_TIMEOUT_SECONDS: "3",
})) as [Instance, Instance];

const REMOTE = "remote";
const GROUP_INTERVAL_MS = 15_000;

// raw-sql: one meeting type for every test; the groups of each test are its own.
const [meetingType] = await database.sql`
	INSERT INTO meeting_type (name, short_name) VALUES ('Collab', 'CB') RETURNING id`;
const typeId = meetingType!.id as string;

/** A protocol of the shared type, planned; its id is the room's id on the collaboration path. */
async function newProtocol(): Promise<string> {
	const [protocol] = await database.sql`
		INSERT INTO protocol (slug, type_id)
		VALUES (${`collab-${randomUUID().slice(0, 8)}-2026-12-10`}, ${typeId})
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
 * A user at the mock provider, signed in on instance A; `cookie` is the session for WebSockets.
 * Each user signs in from an address of its own, so the sign-in limit of one address never applies.
 */
async function person(name: string, groups: string[]) {
	const id = `mi-${randomUUID()}`;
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
	/** Resolves with the close code. */
	closed: Promise<number>;
};
const clients: Client[] = [];

afterEach(() => {
	mock.mock.outage = undefined;
	for (const client of clients.splice(0)) client.socket.terminate();
});

const textOf = (client: Client) => client.doc.get("t").toString();

/** The collaboration path of a protocol on `instance`; resolves with the client, or the refusal's status. */
function connect(
	instance: Instance,
	protocolId: string,
	cookie?: string,
): Promise<Client | number> {
	return new Promise((resolve) => {
		const socket = new WebSocket(
			`${instance.url.replace(/^http/, "ws")}/collab/${protocolId}`,
			{
				headers: {
					origin: PUBLIC_URL,
					...(cookie === undefined ? {} : { cookie }),
				},
			},
		);
		const doc = new Y.Doc();
		const client: Client = {
			socket,
			doc,
			acks: [],
			errors: [],
			closed: new Promise((done) => socket.once("close", (code) => done(code))),
		};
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

/**
 * Connects once `instance` admits the user: a grant made on the other instance reaches this one
 * a moment later.
 */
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

/** Types at the end of a client's text and waits for the server to acknowledge the update. */
async function type(client: Client, typed: string): Promise<void> {
	const before = client.acks.length;
	const text = client.doc.get("t");
	client.doc.transact(() => text.insert(text.length, typed));
	await until(() => client.acks.length > before);
}

it("shares edits between instances with the editors and readers of a protocol", async () => {
	const protocolId = await newProtocol();
	const readers = group("readers");
	const editors = group("editors");
	await grant(a, "internal", [readers]);
	await grant(a, "editorial", [editors]);
	const reader = await person("Rita Reader", [readers]);
	const editor = await person("Ed Editor", [editors]);

	const editorOnA = await admit(a, protocolId, editor.cookie);
	const readerOnB = await admit(b, protocolId, reader.cookie);
	await type(editorOnA, "hello ");
	await until(() => textOf(readerOnB) === "hello ");

	const editorOnB = await admit(b, protocolId, editor.cookie);
	await until(() => textOf(editorOnB) === "hello ");
	await type(editorOnB, "world");
	await until(() => textOf(editorOnA) === "hello world");
}, 30_000);

it("refuses a request without a session and a user without internal access, on both instances", async () => {
	const protocolId = await newProtocol();
	await grant(a, "internal", [group("readers")]);
	const outsider = await person("Otto Outsider", []);
	for (const instance of [a, b]) {
		expect(await connect(instance, protocolId)).toBe(401);
		expect(await connect(instance, protocolId, outsider.cookie)).toBe(403);
	}
}, 30_000);

it("refuses a reader's update with read-only, and keeps the connection open", async () => {
	const protocolId = await newProtocol();
	const readers = group("readers");
	const editors = group("editors");
	await grant(a, "internal", [readers]);
	await grant(a, "editorial", [editors]);
	const reader = await person("Rita Reader", [readers]);
	const editor = await person("Ed Editor", [editors]);

	const readerOnB = await admit(b, protocolId, reader.cookie);
	const editorOnA = await admit(a, protocolId, editor.cookie);
	// Once the reader sees this, the server has handled everything the reader sent on connect.
	await type(editorOnA, "ok");
	await until(() => textOf(readerOnB) === "ok");
	expect(readerOnB.errors).toEqual([]);

	readerOnB.doc.transact(() => readerOnB.doc.get("t").insert(0, "nope"));
	await until(() => readerOnB.errors.length > 0);
	expect(readerOnB.errors).toEqual(["read-only"]);
	expect(readerOnB.socket.readyState).toBe(WebSocket.OPEN);

	// Nothing was stored: a new connection sees only what the editor wrote.
	const later = await admit(a, protocolId, editor.cookie);
	await until(() => textOf(later) === "ok");
}, 30_000);

it("counts a user's messages on both instances against one budget", async () => {
	const protocolId = await newProtocol();
	const editors = group("editors");
	await grant(a, "editorial", [editors]);
	const editor = await person("Bea Budget", [editors]);
	const other = await person("Oda Other", [editors]);
	const onA = await admit(a, protocolId, editor.cookie);
	const onB = await admit(b, protocolId, editor.cookie);
	const otherOnA = await admit(a, protocolId, other.cookie);
	// Once their edits are acknowledged, the frames that the clients sent on connect are counted.
	await type(onA, "a");
	await type(onB, "b");

	const { limit, windowSeconds } = COLLAB_LIMITS.userBudget;
	// The windows are aligned to the clock: begin where this one still has room for the whole test.
	const window = windowSeconds * 1000;
	const left = window - (Temporal.Now.instant().epochMilliseconds % window);
	if (left < 15_000) await new Promise((resolve) => setTimeout(resolve, left));
	await type(onA, "c");
	// raw-sql: uses up the budget but for two messages; sending them all would outlast the window.
	const used = await database.sql`
		UPDATE rate_limit_bucket SET count = ${limit - 2}
		WHERE key = (SELECT 'collab-budget:' || id FROM "user" WHERE email = ${editor.email})
		RETURNING key`;
	expect(used).toHaveLength(1);

	await type(onA, "d");
	await type(onB, "e");
	expect([onA.errors, onB.errors]).toEqual([[], []]);
	for (const client of [onA, onB]) {
		client.doc.get("t").insert(0, "x");
		await until(() => client.errors.length > 0);
		expect(client.errors).toEqual(["rate-limited"]);
	}
	// Somebody else in the same room is not affected.
	await type(otherOnA, "f");
	expect(otherOnA.errors).toEqual([]);
}, 60_000);

it("closes an open connection on the other instance when internal access is revoked", async () => {
	const protocolId = await newProtocol();
	const readers = group("readers");
	await grant(a, "internal", [readers]);
	const reader = await person("Rita Reader", [readers]);
	const readerOnB = await admit(b, protocolId, reader.cookie);

	await grant(a, "internal", []);
	expect(await readerOnB.closed).toBe(CLOSE.policy);
}, 30_000);

it("closes the connection on the other instance within one refresh interval once the provider removes the group", async () => {
	const protocolId = await newProtocol();
	const members = group("members");
	await grant(a, "internal", [members]);
	const member = await person("Max Member", [members]);
	const memberOnB = await admit(b, protocolId, member.cookie);

	const removed = performance.now();
	mockUser(mock, member.id, {
		name: member.name,
		email: member.email,
		groups: [],
	});
	expect(await memberOnB.closed).toBe(CLOSE.policy);
	expect(performance.now() - removed).toBeLessThan(GROUP_INTERVAL_MS);
}, 60_000);

it("closes the connection on the other instance when the provider revokes the session", async () => {
	const protocolId = await newProtocol();
	const members = group("members");
	await grant(a, "internal", [members]);
	const member = await person("Vera Revoked", [members]);
	const memberOnB = await admit(b, protocolId, member.cookie);

	mock.mock.revoke(member.id);
	expect(await memberOnB.closed).toBe(CLOSE.policy);
}, 60_000);

it("closes the connection when the provider stays unreachable past the maximum age", async () => {
	const protocolId = await newProtocol();
	const members = group("members");
	await grant(a, "internal", [members]);
	const member = await person("Otto Outage", [members]);
	const memberOnB = await admit(b, protocolId, member.cookie);

	const started = performance.now();
	mock.mock.outage = 503;
	expect(await memberOnB.closed).toBe(CLOSE.policy);
	// The last successful refresh is at most 10 s before the outage; a beat at most 10 s later
	// ends the session, so the connection ends within 40 s of the outage.
	expect(performance.now() - started).toBeLessThan(45_000);
}, 90_000);

it("closes with going-away when its instance drains, and the instance starts again", async () => {
	const protocolId = await newProtocol();
	const editors = group("editors");
	await grant(a, "editorial", [editors]);
	const editor = await person("Dora Drain", [editors]);
	const editorOnB = await admit(b, protocolId, editor.cookie);

	await kill(b, "SIGTERM");
	expect(await editorOnB.closed).toBe(CLOSE.draining);
	await restart(b);
}, 60_000);

it("keeps the acknowledged edits when an instance is killed, and clients reconnect elsewhere", async () => {
	const protocolId = await newProtocol();
	const editors = group("editors");
	await grant(a, "editorial", [editors]);
	const editor = await person("Kay Killed", [editors]);
	const editorOnB = await admit(b, protocolId, editor.cookie);
	await type(editorOnB, "kept ");

	await kill(b, "SIGKILL");
	await editorOnB.closed;
	const elsewhere = await admit(a, protocolId, editor.cookie);
	await until(() => textOf(elsewhere) === "kept ");
}, 60_000);

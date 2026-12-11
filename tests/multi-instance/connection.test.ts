import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Awareness } from "@y/protocols/awareness";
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
import { RoomConnection } from "#lib/editor/connection/room.ts";
import type { SocketLike } from "#lib/editor/source/socket.ts";
import { FRAME_SYNC, step1Frame } from "#lib/server/collab/wire.ts";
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
 * Connection UX (P5-10) across instances: a browser's room keeps its edits through a drain and through
 * a crash of the instance it is on, and reconnects to the instance that is still running. The room is
 * the app's own `RoomConnection`; the sockets are `ws` clients behind the `SocketLike` interface.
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

const SOURCE = "source";
const REMOTE = "remote";

// raw-sql: one meeting type for these tests; each test has its own protocol and group.
const [meetingType] = await database.sql`
	INSERT INTO meeting_type (name, short_name) VALUES ('Connection', 'CU') RETURNING id`;
const typeId = meetingType!.id as string;

async function newProtocol(): Promise<string> {
	const [protocol] = await database.sql`
		INSERT INTO protocol (slug, type_id)
		VALUES (${`conn-${randomUUID().slice(0, 8)}-2026-12-11`}, ${typeId})
		RETURNING id`;
	return protocol!.id as string;
}

/** Gives a group editorial access to the shared type, through instance `instance`. */
async function grant(instance: Instance, groups: string[]) {
	const response = await fetch(
		`${instance.url}/test/access?${new URLSearchParams({ type: typeId, level: "editorial", groups: groups.join(",") })}`,
	);
	expect(response.status).toBe(200);
}

/** A user at the mock provider, signed in on instance A; `cookie` is the session for WebSockets. */
async function person(name: string, groups: string[]) {
	const id = `conn-${randomUUID()}`;
	mockUser(mock, id, { name, email: `${id}@example.org`, groups });
	const address = `198.51.${Math.floor(Math.random() * 256)}.${1 + Math.floor(Math.random() * 254)}`;
	const cookies = await signIn(mock, id, a, a, address);
	return { cookie: cookies.header() };
}

function running(instance: Instance): boolean {
	return (
		instance.process.exitCode === null && instance.process.signalCode === null
	);
}

/**
 * The socket of a room, on the first running instance in `order` (a plain load balancer picks among
 * the running instances; a killed one refuses the connection).
 */
function socketOn(
	order: Instance[],
	protocolId: string,
	cookie: string,
): SocketLike {
	const instance = order.find(running) ?? order[0]!;
	const socket = new WebSocket(
		`${instance.url.replace(/^http/, "ws")}/collab/${protocolId}`,
		{ headers: { origin: PUBLIC_URL, cookie } },
	);
	const like: SocketLike = {
		binaryType: "arraybuffer",
		send: (data) => socket.send(data),
		close: (code, reason) => socket.close(code, reason),
		onopen: null,
		onmessage: null,
		onclose: null,
	};
	socket.on("open", () => like.onopen?.({}));
	socket.on("message", (data: Buffer) => {
		like.onmessage?.({ data: new Uint8Array(data).buffer });
	});
	socket.on("close", (code) => like.onclose?.({ code }));
	socket.on("error", () => undefined);
	return like;
}

/** A room of the test's user, reconnecting over `order`. */
const rooms: RoomConnection[] = [];
function roomOf(order: Instance[], protocolId: string, cookie: string) {
	const doc = new Y.Doc();
	const room = new RoomConnection({
		doc,
		awareness: new Awareness(doc),
		url: `${order[0]!.url}/collab/${protocolId}`,
		// The top of the backoff: the "reconnecting" state lasts long enough to be seen.
		random: () => 0.99,
		open: () => socketOn(order, protocolId, cookie),
	});
	rooms.push(room);
	return { doc, room };
}

/** A plain Yjs client on one instance, to read what the server holds. */
function observe(instance: Instance, protocolId: string, cookie: string) {
	const doc = new Y.Doc();
	const socket = new WebSocket(
		`${instance.url.replace(/^http/, "ws")}/collab/${protocolId}`,
		{ headers: { origin: PUBLIC_URL, cookie } },
	);
	socket.on("open", () => socket.send(step1Frame(doc)));
	socket.on("message", (data: Buffer) => {
		const decoder = decoding.createDecoder(new Uint8Array(data));
		if (decoding.readVarUint(decoder) !== FRAME_SYNC) return;
		const reply = encoding.createEncoder();
		encoding.writeVarUint(reply, FRAME_SYNC);
		readSyncMessage(decoder, reply, doc, REMOTE);
		if (encoding.length(reply) > 1) socket.send(encoding.toUint8Array(reply));
	});
	socket.on("error", () => undefined);
	observers.push(socket);
	return () => doc.get(SOURCE).toString();
}
const observers: WebSocket[] = [];

afterEach(() => {
	for (const room of rooms.splice(0)) room.close();
	for (const socket of observers.splice(0)) socket.terminate();
});

it("keeps the edits of a browser through a graceful drain and reconnects to the other instance", async () => {
	const protocolId = await newProtocol();
	const editors = `editors-${randomUUID().slice(0, 8)}`;
	await grant(a, [editors]);
	const ana = await person("Ana Editor", [editors]);

	const order = [a, b];
	const { doc, room } = roomOf(order, protocolId, ana.cookie);
	await until(() => room.state.status === "live");
	doc.get(SOURCE).insert(0, "before ");
	const readB = observe(b, protocolId, ana.cookie);
	await until(() => readB() === "before ");

	// The drain: instance A closes its sockets with 1001 and exits; the room reconnects at once to B.
	await kill(a, "SIGTERM");
	doc.get(SOURCE).insert(doc.get(SOURCE).length, "during ");
	await until(() => room.state.status === "live" && !room.state.unsaved);
	await until(() => readB() === "before during ");

	await restart(a);
	const readA = observe(a, protocolId, ana.cookie);
	doc.get(SOURCE).insert(doc.get(SOURCE).length, "after ");
	await until(() => readA() === "before during after ");
	expect(room.state.unsaved).toBe(false);
}, 120_000);

it("keeps the edits made while an instance crashed, and sends them when the room reconnects", async () => {
	const protocolId = await newProtocol();
	const editors = `editors-${randomUUID().slice(0, 8)}`;
	await grant(a, [editors]);
	const ben = await person("Ben Editor", [editors]);

	const order = [a, b];
	const { doc, room } = roomOf(order, protocolId, ben.cookie);
	await until(() => room.state.status === "live");

	// The crash: no close frame. The room retries with backoff, and only B is running.
	await kill(a, "SIGKILL");
	await until(() => room.state.status === "reconnecting");
	doc.get(SOURCE).insert(0, "crashed ");
	expect(room.state.unsaved).toBe(true);
	await until(
		() => room.state.status === "live" && !room.state.unsaved,
		60_000,
	);

	const readB = observe(b, protocolId, ben.cookie);
	await until(() => readB() === "crashed ");

	await restart(a);
	const readA = observe(a, protocolId, ben.cookie);
	await until(() => readA() === "crashed ");
}, 120_000);

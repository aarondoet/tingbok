import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import * as Y from "@y/y";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { createBus } from "../bus/index.ts";
import type { Bus } from "../bus/index.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import type { Policy } from "../permissions/policy.ts";
import type { Actor } from "../permissions/types.ts";
import { createCollabServer, type CollabServer } from "./server.ts";
import { createCollabStore } from "./store.ts";
import { FRAME_ACK, FRAME_ERROR, FRAME_SYNC } from "./wire.ts";

/*
 * The collaboration server on two instances of one database, with the real log and the real bus:
 * an update written on one instance reaches a client of the other, a reader's update is refused,
 * and a client that reconnects after its instance drained finds what was acknowledged.
 */
const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 8);
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

// raw-sql: a meeting type and a protocol, the parents of the log.
const [type] = await database.sql`
	INSERT INTO meeting_type (name, short_name) VALUES ('Board', 'BI') RETURNING id`;
const [protocol] = await database.sql`
	INSERT INTO protocol (slug, type_id)
	VALUES (${`collab-server-${crypto.randomUUID().slice(0, 8)}-2026-12-10`}, ${type!.id as string})
	RETURNING id`;
const protocolId = protocol!.id as string;

// raw-sql: two users, the authors of the updates (the log refers to them).
async function newUser(name: string): Promise<string> {
	const [row] = await database.sql`
		INSERT INTO "user" (name, email, locale)
		VALUES (${name}, ${`${name}-${crypto.randomUUID()}@example.test`}, 'en')
		RETURNING id`;
	return row!.id as string;
}
const writerId = await newUser("Ada");
const readerId = await newUser("Grace");

/** Writers may edit; readers may only read the internal version. */
function policy(): Policy {
	return {
		can: (actor: Actor, permission: string) => {
			if (actor.kind !== "user") return false;
			if (actor.id === writerId) return true;
			return (
				actor.id === readerId && permission === "core:protocol.read-internal"
			);
		},
	} as unknown as Policy;
}

type Instance = {
	bus: Bus;
	collab: CollabServer;
	http: Server;
	url: string;
};

const instances: Instance[] = [];

/** One app instance: its own bus connection, its own server, its own port. */
async function startInstance(name: string): Promise<Instance> {
	const bus = await createBus(
		{ ...config, instanceId: `instance-${name}` },
		{ database: db, log },
	);
	const store = createCollabStore({
		database: db,
		bus,
		jobs: { enqueue: vi.fn(async () => undefined) } as never,
		recordAttribution: async () => undefined,
	});
	const collab = createCollabServer({
		bus,
		store,
		access: {
			groups: {
				current: vi.fn(async () => ({
					kind: "groups" as const,
					groups: new Set<string>(),
				})),
			},
			loadProtocol: (id: string) =>
				db.query.protocol.findFirst({
					columns: { id: true, typeId: true, status: true },
					where: { id },
				}),
			loadPolicy: async () => policy(),
		},
		consumeBudget: async () => true,
		session: async (headers) => headers.get("x-user") ?? undefined,
		origin: "http://app.test",
		groupsRefreshSeconds: 300,
		accessTopic: "type-access",
		log,
	});
	const http = createServer();
	http.on("upgrade", (req, socket, head) => {
		if (!collab.handleUpgrade(req, socket, head)) socket.destroy();
	});
	const url = await new Promise<string>((resolve) =>
		http.listen(0, "127.0.0.1", () => {
			const { port } = http.address() as AddressInfo;
			resolve(`ws://127.0.0.1:${port}`);
		}),
	);
	const instance = { bus, collab, http, url };
	instances.push(instance);
	return instance;
}

beforeAll(async () => {
	await startInstance("a");
	await startInstance("b");
});

afterAll(async () => {
	for (const instance of instances) {
		await instance.collab.drain();
		await instance.bus.close();
		await new Promise<void>((resolve) => instance.http.close(() => resolve()));
	}
	await close();
});

/** Opens a socket as `user` on `instance`, collecting its frames from the start. */
async function open(instance: Instance, user: string) {
	const socket = new WebSocket(`${instance.url}/collab/${protocolId}`, {
		headers: { "x-user": user },
	});
	const frames: Uint8Array[] = [];
	socket.on("message", (data: Buffer) => frames.push(new Uint8Array(data)));
	await new Promise<void>((resolve, reject) => {
		socket.on("open", () => resolve());
		socket.on("error", reject);
	});
	return { socket, frames };
}

/** A client's update frame: sync message, update sub-message. */
function updateFrame(update: Uint8Array): Buffer {
	const encoder = encoding.createEncoder();
	encoding.writeVarUint(encoder, FRAME_SYNC);
	encoding.writeVarUint(encoder, 2);
	encoding.writeVarUint8Array(encoder, update);
	return Buffer.from(encoding.toUint8Array(encoder));
}

/** The text of an update written by a client, as the writer's document holds it. */
function textOf(text: string): { doc: Y.Doc; update: Uint8Array } {
	const doc = new Y.Doc();
	doc.get("t").insert(0, text);
	return { doc, update: Y.encodeStateAsUpdate(doc) };
}

/** The update frames a client has received, applied to its own document. */
function replicaOf(frames: Uint8Array[]): Y.Doc {
	const doc = new Y.Doc();
	for (const frame of frames) {
		const decoder = decoding.createDecoder(frame);
		if (decoding.readVarUint(decoder) !== FRAME_SYNC) continue;
		const sub = decoding.readVarUint(decoder);
		if (sub === 2 || sub === 1) {
			Y.applyUpdate(doc, decoding.readVarUint8Array(decoder));
		}
	}
	return doc;
}

describe("the collaboration server on two instances", () => {
	it("delivers an update written on one instance to a client of the other", async () => {
		const [a, b] = instances as [Instance, Instance];
		const writer = await open(a, writerId);
		const watcher = await open(b, readerId);
		writer.socket.send(updateFrame(textOf("hello from a").update));

		await vi.waitFor(() =>
			expect(writer.frames.some((f) => f[0] === FRAME_ACK)).toBe(true),
		);
		await vi.waitFor(
			() =>
				expect(replicaOf(watcher.frames).get("t").toString()).toBe(
					"hello from a",
				),
			{ timeout: 5_000 },
		);
		writer.socket.close();
		watcher.socket.close();
	});

	it("refuses a reader's update and tells the reader why", async () => {
		const [, b] = instances as [Instance, Instance];
		const readerSocket = await open(b, readerId);
		readerSocket.socket.send(updateFrame(textOf("not allowed").update));
		await vi.waitFor(() => {
			const error = readerSocket.frames.find((f) => f[0] === FRAME_ERROR);
			expect(error).toBeDefined();
			const decoder = decoding.createDecoder(error!);
			decoding.readVarUint(decoder);
			expect(decoding.readVarString(decoder)).toBe("read-only");
		});
		readerSocket.socket.close();
	});

	it("finds the acknowledged text on another instance after its instance drained", async () => {
		const [a, b] = instances as [Instance, Instance];
		const writer = await open(a, writerId);
		writer.socket.send(updateFrame(textOf("kept after the drain").update));
		await vi.waitFor(() =>
			expect(writer.frames.some((f) => f[0] === FRAME_ACK)).toBe(true),
		);
		await a.collab.drain();

		const reconnected = await open(b, readerId);
		// The client asks for what it lacks: an empty state vector asks for the whole document.
		const ask = encoding.createEncoder();
		encoding.writeVarUint(ask, FRAME_SYNC);
		encoding.writeVarUint(ask, 0);
		encoding.writeVarUint8Array(ask, Y.encodeStateVector(new Y.Doc()));
		reconnected.socket.send(Buffer.from(encoding.toUint8Array(ask)));
		await vi.waitFor(() =>
			expect(replicaOf(reconnected.frames).get("t").toString()).toContain(
				"kept after the drain",
			),
		);
		reconnected.socket.close();
	});
});

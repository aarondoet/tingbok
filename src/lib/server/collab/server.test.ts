import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import * as Y from "@y/y";
import { Awareness, encodeAwarenessUpdate } from "@y/protocols/awareness";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import type { Bus, BusMessage } from "../bus/index.ts";
import type { CurrentGroups } from "../auth/groups.ts";
import type { Policy } from "../permissions/policy.ts";
import { createCollabServer, type CollabServer } from "./server.ts";
import { CLOSE } from "./wire.ts";

const PROTOCOL = "0190a3f2-7c1e-7d4a-9b8e-1234567890ab";
const ORIGIN = "http://app.test";

/** A bus that records its subscriptions, so a test can deliver messages to them. */
function fakeBus() {
	const subscriptions: {
		channel: string;
		handler: (message: BusMessage) => void;
	}[] = [];
	const resyncs: (() => void | Promise<void>)[] = [];
	const unsubscribe = vi.fn();
	const bus = {
		publish: vi.fn(async () => undefined),
		publishNow: vi.fn(async () => undefined),
		subscribe: vi.fn(
			(
				channel: string,
				handler: (message: BusMessage) => void,
			): (() => void) => {
				subscriptions.push({ channel, handler });
				return unsubscribe;
			},
		),
		onResync: vi.fn((handler: () => void | Promise<void>) => {
			resyncs.push(handler);
			return unsubscribe;
		}),
		health: vi.fn(),
		close: vi.fn(async () => undefined),
	};
	/** Delivers a payload to every subscription of `channel`, as the bus would. */
	function deliver(channel: string, payload: string): void {
		for (const sub of subscriptions) {
			if (sub.channel === channel) {
				sub.handler({
					channel,
					payload,
					origin: "other",
					own: false,
				} as BusMessage);
			}
		}
	}
	return { bus, deliver, resyncs, unsubscribe };
}

/** Stored updates of a fake log, and the calls made to it. */
function fakeStore() {
	return {
		load: vi.fn(async () => ({ doc: new Y.Doc(), upToId: 0 })),
		readSince: vi.fn(async () => ({ kind: "updates" as const, updates: [] })),
		append: vi.fn(async () => 1),
	};
}

type Harness = ReturnType<typeof harness>;

/**
 * A collaboration server with fakes for the bus, the log, the groups and the policy, served by a
 * real HTTP server on a free port. `canEdit` and `groups` change what the policy and the groups say.
 */
function harness(
	options: {
		session?: (headers: Headers) => Promise<string | undefined>;
		canRead?: boolean;
		canEdit?: boolean;
		groups?: CurrentGroups;
		protocol?: boolean;
		store?: ReturnType<typeof fakeStore>;
	} = {},
) {
	const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
	const { bus, deliver, resyncs, unsubscribe } = fakeBus();
	const store = options.store ?? fakeStore();
	const state = {
		canRead: options.canRead ?? true,
		canEdit: options.canEdit ?? true,
		groups:
			options.groups ??
			({ kind: "groups", groups: new Set() } as CurrentGroups),
		protocol: options.protocol ?? true,
	};
	const can = vi.fn((...args: unknown[]) => {
		if (args[1] === "core:protocol.edit") return state.canEdit;
		return state.canRead;
	});
	const server: CollabServer = createCollabServer({
		bus: bus as unknown as Bus,
		store,
		access: {
			groups: { current: vi.fn(async () => state.groups) },
			loadProtocol: vi.fn(async () =>
				state.protocol
					? { id: PROTOCOL, typeId: "t", status: "draft" as const }
					: undefined,
			),
			loadPolicy: vi.fn(async () => ({ can }) as unknown as Policy),
		},
		consumeBudget: vi.fn(async () => true),
		session:
			options.session ??
			(async (headers) =>
				headers.get("cookie") === "session=ok" ? "user-1" : undefined),
		origin: ORIGIN,
		groupsRefreshSeconds: 300,
		accessTopic: "type-access",
		log,
	});
	const http: Server = createServer();
	http.on("upgrade", (req, socket, head) => {
		if (!server.handleUpgrade(req, socket, head)) socket.destroy();
	});
	return {
		server,
		http,
		store,
		log,
		state,
		deliver,
		resyncs,
		unsubscribe,
		bus,
	};
}

/** Listens on a free port; resolves with the base address. */
function listen(http: Server): Promise<string> {
	return new Promise((resolve) => {
		http.listen(0, "127.0.0.1", () => {
			const { port } = http.address() as AddressInfo;
			resolve(`ws://127.0.0.1:${port}`);
		});
	});
}

/**
 * Connects a client; resolves with the open socket, or with the HTTP status it was refused with.
 * Frames are collected from the start, since the first one may arrive with the handshake.
 */
function connect(
	base: string,
	path: string,
	headers: Record<string, string> = {},
): Promise<{ socket: WebSocket; frames: Buffer[] } | { status: number }> {
	return new Promise((resolve) => {
		const socket = new WebSocket(`${base}${path}`, { headers });
		const frames: Buffer[] = [];
		socket.on("message", (data) => frames.push(data as Buffer));
		socket.on("open", () => resolve({ socket, frames }));
		socket.on("unexpected-response", (_req, res) => {
			resolve({ status: res.statusCode ?? 0 });
		});
		socket.on("error", () => undefined);
	});
}

/** Resolves with the close code of a socket. */
function closed(socket: WebSocket): Promise<number> {
	return new Promise((resolve) => socket.on("close", (code) => resolve(code)));
}

const COOKIE = { cookie: "session=ok", origin: ORIGIN };

describe("the collaboration server's admission", () => {
	let h: Harness;
	let base: string;
	const sockets: WebSocket[] = [];

	beforeEach(async () => {
		h = harness();
		base = await listen(h.http);
	});

	afterEach(async () => {
		for (const socket of sockets) socket.terminate();
		sockets.length = 0;
		await h.server.drain();
		await new Promise<void>((resolve) => h.http.close(() => resolve()));
	});

	it("tells the open room of a protocol that its log grew, and ignores a protocol with no room", async () => {
		const result = await connect(base, `/collab/${PROTOCOL}`, COOKIE);
		if (!("socket" in result)) throw new Error("the reader was refused");
		sockets.push(result.socket);
		h.server.notifyRooms(PROTOCOL);
		await vi.waitFor(() => expect(h.store.readSince).toHaveBeenCalled());
		const calls = h.store.readSince.mock.calls.length;
		h.server.notifyRooms("00000000-0000-4000-8000-0000000000aa");
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(h.store.readSince.mock.calls.length).toBe(calls);
	});

	it("leaves paths that are not its own to other handlers", () => {
		const req = { url: "/healthz", headers: {} } as never;
		expect(h.server.handleUpgrade(req, {} as never, Buffer.alloc(0))).toBe(
			false,
		);
		const bare = { headers: {} } as never;
		expect(h.server.handleUpgrade(bare, {} as never, Buffer.alloc(0))).toBe(
			false,
		);
	});

	it("refuses a protocol id that is not an id", async () => {
		expect(await connect(base, "/collab/not-an-id", COOKIE)).toEqual({
			status: 404,
		});
	});

	it("refuses an origin other than the app's", async () => {
		expect(
			await connect(base, `/collab/${PROTOCOL}`, {
				cookie: "session=ok",
				origin: "https://evil.test",
			}),
		).toEqual({ status: 403 });
	});

	it("refuses a request without a session", async () => {
		expect(
			await connect(base, `/collab/${PROTOCOL}`, { origin: ORIGIN }),
		).toEqual({ status: 401 });
	});

	it("refuses a user whose sessions have ended", async () => {
		h.state.groups = { kind: "ended", reason: "rejected" };
		expect(await connect(base, `/collab/${PROTOCOL}`, COOKIE)).toEqual({
			status: 401,
		});
	});

	it("refuses a protocol that does not exist", async () => {
		h.state.protocol = false;
		expect(await connect(base, `/collab/${PROTOCOL}`, COOKIE)).toEqual({
			status: 404,
		});
	});

	it("refuses a public reader, who may not read the internal version", async () => {
		h.state.canRead = false;
		h.state.canEdit = false;
		expect(await connect(base, `/collab/${PROTOCOL}`, COOKIE)).toEqual({
			status: 403,
		});
	});

	it("answers 500 when the admission itself fails", async () => {
		const failing = harness({
			session: async () => {
				throw new Error("the session store is down");
			},
		});
		const url = await listen(failing.http);
		expect(await connect(url, `/collab/${PROTOCOL}`, COOKIE)).toEqual({
			status: 500,
		});
		expect(failing.log.error).toHaveBeenCalled();
		await failing.server.drain();
		await new Promise<void>((resolve) => failing.http.close(() => resolve()));
	});

	it("admits a reader and sends the state of the room", async () => {
		const result = await connect(base, `/collab/${PROTOCOL}`, COOKIE);
		if (!("socket" in result)) throw new Error("the reader was refused");
		sockets.push(result.socket);
		await vi.waitFor(() => expect(result.frames.length).toBeGreaterThan(0));
		expect(result.frames[0]![0]).toBe(0);
		expect(h.server.count()).toBe(1);
		// A sync step 1 with an empty state vector: answered by the room's state, with the default clock.
		result.socket.send(Buffer.from([0, 0, 1, 0]));
		await vi.waitFor(() => expect(result.frames.length).toBeGreaterThan(1));
		result.socket.close();
		await closed(result.socket);
		await vi.waitFor(() => expect(h.server.count()).toBe(0));
	});

	it("admits a connection without an Origin header, as non-browser clients send none", async () => {
		const result = await connect(base, `/collab/${PROTOCOL}`, {
			cookie: "session=ok",
		});
		expect("socket" in result).toBe(true);
		if ("socket" in result) sockets.push(result.socket);
	});

	it("ends a room that cannot be loaded with an internal error", async () => {
		const store = fakeStore();
		store.load.mockRejectedValue(new Error("connection lost"));
		const broken = harness({ store });
		const url = await listen(broken.http);
		const result = await connect(url, `/collab/${PROTOCOL}`, COOKIE);
		if (!("socket" in result)) throw new Error("the reader was refused");
		expect(await closed(result.socket)).toBe(CLOSE.failure);
		expect(broken.log.error).toHaveBeenCalled();
		await broken.server.drain();
		await new Promise<void>((resolve) => broken.http.close(() => resolve()));
	});

	it("ends the connections when the access lists change on the bus", async () => {
		const result = await connect(base, `/collab/${PROTOCOL}`, COOKIE);
		if (!("socket" in result)) throw new Error("the reader was refused");
		sockets.push(result.socket);
		const code = closed(result.socket);
		h.deliver("cache", "something-else");
		h.state.canRead = false;
		h.state.canEdit = false;
		h.deliver("cache", "type-access");
		expect(await code).toBe(CLOSE.policy);
	});

	it("re-checks the connections on demand, and drains them with the going-away code", async () => {
		const result = await connect(base, `/collab/${PROTOCOL}`, COOKIE);
		if (!("socket" in result)) throw new Error("the reader was refused");
		sockets.push(result.socket);
		const code = closed(result.socket);
		await h.server.recheckAll();
		await h.server.drain();
		expect(await code).toBe(CLOSE.draining);
		expect(h.unsubscribe).toHaveBeenCalled();
	});

	it("catches the rooms up when the bus reconnects", async () => {
		const result = await connect(base, `/collab/${PROTOCOL}`, COOKIE);
		if (!("socket" in result)) throw new Error("the reader was refused");
		sockets.push(result.socket);
		for (const resync of h.resyncs) await resync();
		expect(h.store.load).toHaveBeenCalled();
	});

	it("reads an update message of the bus into its room", async () => {
		const result = await connect(base, `/collab/${PROTOCOL}`, COOKIE);
		if (!("socket" in result)) throw new Error("the reader was refused");
		sockets.push(result.socket);
		h.deliver("collab", `${PROTOCOL}:9`);
		await vi.waitFor(() => expect(h.store.readSince).toHaveBeenCalled());
		h.deliver("collab", "malformed");
		h.deliver("collab", `${"0".repeat(36)}:9`);
		expect(h.store.readSince).toHaveBeenCalledTimes(1);
	});

	it("keeps the awareness of another instance for the room", async () => {
		const result = await connect(base, `/collab/${PROTOCOL}`, COOKIE);
		if (!("socket" in result)) throw new Error("the reader was refused");
		sockets.push(result.socket);
		const { frames } = result;
		const awareness = new Awareness(new Y.Doc());
		awareness.setLocalState({ name: "Grace" });
		const update = encodeAwarenessUpdate(awareness, [awareness.clientID]);
		const payload = `awareness:${PROTOCOL}:${Buffer.from(update).toString("base64")}`;
		h.deliver("collab", payload);
		await vi.waitFor(() => expect(frames.some((f) => f[0] === 1)).toBe(true));
	});

	it("ignores the awareness of a protocol with no room on this instance", async () => {
		const awareness = new Awareness(new Y.Doc());
		awareness.setLocalState({ name: "Grace" });
		const update = encodeAwarenessUpdate(awareness, [awareness.clientID]);
		const other = "00000000-0000-7000-8000-000000000000";
		h.deliver(
			"collab",
			`awareness:${other}:${Buffer.from(update).toString("base64")}`,
		);
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(h.store.readSince).not.toHaveBeenCalled();
	});
});

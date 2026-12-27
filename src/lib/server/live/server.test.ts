import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { LiveTopicDefinition, PluginId } from "@tingbok/plugin-sdk";
import { liveKey } from "@tingbok/plugin-sdk/runtime";
import * as v from "valibot";
import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import type { CurrentGroups } from "../auth/groups.ts";
import type { BusMessage } from "../bus/index.ts";
import type { Actor } from "../permissions/types.ts";
import { CLOSE } from "../ws/close.ts";
import type { ServerMessage } from "./connection.ts";
import { LIVE_LIMITS, type LiveLimits } from "./limits.ts";
import { createLiveServer, type LiveServerDeps } from "./server.ts";

const ORIGIN = "http://app.test";
const OPEN = "acme:polls/open";
const CLOSED = "acme:polls/closed";

const cleanups: (() => void)[] = [];
afterEach(() => {
	for (const cleanup of cleanups.splice(0)) cleanup();
	vi.useRealTimers();
});

/** The live server behind a real HTTP server, with fakes for the bus, the sessions, the groups and the plugin. */
async function start({
	limits = {},
	groupsRefreshSeconds = 300,
	...over
}: { limits?: Partial<LiveLimits> } & Partial<
	Omit<LiveServerDeps, "limits">
> = {}) {
	let deliver: (message: BusMessage) => void = () => undefined;
	let resync: () => unknown = () => undefined;
	const unsubscribe = vi.fn();
	const log = { warn: vi.fn(), error: vi.fn() };
	const allow = vi.fn<(params: unknown) => Promise<boolean>>(async () => true);
	/** Who the plugin's code acts for while `allow` is called. */
	const actors: Actor[] = [];
	const topics: Record<string, LiveTopicDefinition> = {
		[OPEN]: { params: v.object({ id: v.string() }), public: true, allow },
		[CLOSED]: {
			params: v.object({ id: v.string(), more: v.optional(v.unknown()) }),
			allow,
		} as never,
	};
	const current = vi.fn(async (userId: string): Promise<CurrentGroups> => ({
		kind: "groups",
		groups: new Set([`of-${userId}`]),
	}));
	const consume = vi.fn(async () => true);
	const live = createLiveServer({
		bus: {
			subscribe: (_channel, handler) => {
				deliver = handler;
				return unsubscribe;
			},
			onResync: (handler) => {
				resync = handler;
				return unsubscribe;
			},
		},
		topic: (name) =>
			topics[name] && {
				plugin: "acme:polls" as PluginId,
				definition: topics[name],
			},
		run: (actor, fn) => {
			actors.push(actor);
			return fn();
		},
		session: async (headers) => headers.get("cookie") ?? undefined,
		groups: { current },
		consume,
		origin: ORIGIN,
		groupsRefreshSeconds,
		limits: { ...LIVE_LIMITS, ...limits },
		log,
		...over,
	});
	const http: Server = createServer();
	http.on("upgrade", (req, socket, head) => {
		if (!live.handleUpgrade(req, socket, head, "192.0.2.1")) socket.destroy();
	});
	await new Promise<void>((done) => http.listen(0, "127.0.0.1", done));
	cleanups.push(() => http.close());
	const { port } = http.address() as AddressInfo;

	/** Opens a connection as `user` (or as a visitor); resolves with the status when it is refused. */
	async function connect(
		user?: string,
		{
			path = "/live",
			origin = ORIGIN,
		}: { path?: string; origin?: string } = {},
	) {
		const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`, {
			headers: { origin, ...(user === undefined ? {} : { cookie: user }) },
		});
		cleanups.push(() => socket.terminate());
		const messages: ServerMessage[] = [];
		socket.on("message", (data) =>
			messages.push(JSON.parse((data as Buffer).toString())),
		);
		const closed = new Promise<number>((done) => socket.once("close", done));
		socket.on("error", () => undefined);
		const status = await new Promise<number>((done) => {
			socket.once("open", () => done(101));
			socket.once("unexpected-response", (_req, res) => done(res.statusCode!));
			socket.once("close", () => done(0));
		});
		return {
			status,
			socket,
			messages,
			closed,
			send: (message: unknown) =>
				socket.send(
					typeof message === "string" || Buffer.isBuffer(message)
						? message
						: JSON.stringify(message),
				),
			/** Listens to a topic and waits for the answer. */
			async listen(id: number, topic = OPEN, params: unknown = { id: "a" }) {
				const before = messages.length;
				this.send({ type: "subscribe", id, topic, params });
				await vi.waitFor(() => expect(messages.length).toBeGreaterThan(before));
				return messages.at(-1)!;
			},
		};
	}
	return {
		live,
		log,
		allow,
		actors,
		topics,
		current,
		consume,
		unsubscribe,
		connect,
		changed: (topic = OPEN, params: object = { id: "a" }) =>
			deliver({ payload: liveKey(topic, params)! } as BusMessage),
		resync: () => resync(),
	};
}

describe("opening a live connection", () => {
	it("answers only its own path", async () => {
		const { connect } = await start();
		expect((await connect("ada", { path: "/live/x" })).status).toBe(0);
		expect((await connect("ada", { path: "/live?x=1" })).status).toBe(101);
	});

	it("refuses the page of another site", async () => {
		const { connect } = await start();
		const { status } = await connect("ada", { origin: "http://evil.test" });
		expect(status).toBe(403);
	});

	it("counts the connections of a user, and those of visitors by their address", async () => {
		const { connect, consume } = await start();
		await connect("ada");
		await connect();
		expect(consume.mock.calls).toEqual([
			[{ key: "live-connect:user:ada", ...LIVE_LIMITS.connectionsPerUser }],
			[
				{
					key: "live-connect:address:192.0.2.1",
					...LIVE_LIMITS.connectionsPerAddress,
				},
			],
		]);
		consume.mockResolvedValueOnce(false);
		expect((await connect("ada")).status).toBe(429);
	});

	it("counts visitors without a known address together", async () => {
		const consume = vi.fn(async () => false);
		const { live } = await start({ consume });
		const end = vi.fn();
		live.handleUpgrade(
			{ url: "/live", headers: {} } as never,
			{ end } as never,
			Buffer.alloc(0),
			undefined,
		);
		await vi.waitFor(() => expect(end).toHaveBeenCalledOnce());
		expect(consume).toHaveBeenCalledWith(
			expect.objectContaining({ key: "live-connect:address:unknown" }),
		);
		expect(live.handleUpgrade({} as never, {} as never, end as never, "")).toBe(
			false,
		);
	});

	it("answers 500 when the session cannot be read", async () => {
		const { connect, log } = await start({
			session: async () => {
				throw new Error("no database");
			},
		});
		expect((await connect("ada")).status).toBe(500);
		expect(log.error).toHaveBeenCalledOnce();
	});
});

describe("listening", () => {
	it("tells a page of each change of what it listens to, and of nothing else", async () => {
		const { connect, changed, allow, actors } = await start();
		const page = await connect("ada");
		expect(await page.listen(1)).toEqual({ type: "ready", id: 1 });
		expect(await page.listen(2, CLOSED)).toEqual({ type: "ready", id: 2 });
		expect(allow).toHaveBeenCalledWith({ id: "a" });
		expect(actors[0]).toEqual({
			kind: "user",
			id: "ada",
			groups: new Set(["of-ada"]),
		});
		changed(OPEN, { id: "b" });
		changed();
		await vi.waitFor(() =>
			expect(page.messages.at(-1)).toEqual({ type: "changed", id: 1 }),
		);
		expect(page.messages).toHaveLength(3);
	});

	it("lets a visitor listen to a public topic, as a visitor", async () => {
		const { connect, actors } = await start();
		const page = await connect();
		expect(await page.listen(1)).toMatchObject({ type: "ready" });
		expect(actors).toEqual([{ kind: "anonymous" }]);
		expect(await page.listen(2, CLOSED)).toEqual({
			type: "refused",
			id: 2,
			retry: false,
		});
		expect(actors).toHaveLength(1);
	});

	it.each([
		["a topic nobody defined", "acme:polls/none", { id: "a" }],
		["params that do not fit", OPEN, {}],
		["params that are not plain values", CLOSED, { id: "a", more: [1] }],
	])("refuses %s", async (_case, topic, params) => {
		const { connect, allow } = await start();
		const page = await connect("ada");
		expect(await page.listen(1, topic, params)).toEqual({
			type: "refused",
			id: 1,
			retry: false,
		});
		expect(allow).not.toHaveBeenCalled();
	});

	it("refuses what the plugin does not allow, and more topics than one page may have", async () => {
		const { connect, allow } = await start({
			limits: { topicsPerConnection: 1 },
		});
		const page = await connect("ada");
		allow.mockResolvedValueOnce(false);
		const refused = { type: "refused", retry: false };
		expect(await page.listen(1)).toMatchObject(refused);
		expect(await page.listen(2)).toMatchObject({ type: "ready" });
		expect(await page.listen(3)).toMatchObject(refused);
	});

	it("says that asking again may help when the plugin fails or takes too long", async () => {
		const { connect, allow, log } = await start({
			limits: { allowTimeoutMs: 20 },
		});
		const page = await connect("ada");
		const again = { type: "refused", retry: true };
		allow.mockRejectedValueOnce(new Error("broken"));
		expect(await page.listen(1)).toMatchObject(again);
		allow.mockReturnValueOnce(new Promise(() => undefined));
		expect(await page.listen(2)).toMatchObject(again);
		expect(log.error).toHaveBeenCalledTimes(2);
	});

	it("stops when the page stops, also while the plugin is still asked", async () => {
		const { connect, changed, allow } = await start();
		const page = await connect("ada");
		await page.listen(1);
		page.send({ type: "unsubscribe", id: 1 });
		page.send({ type: "unsubscribe", id: 9 });
		const { promise, resolve } = Promise.withResolvers<boolean>();
		allow.mockReturnValueOnce(promise);
		page.send({ type: "subscribe", id: 2, topic: OPEN, params: { id: "a" } });
		page.send({ type: "unsubscribe", id: 2 });
		await vi.waitFor(() => expect(allow).toHaveBeenCalledTimes(2));
		// The answer to the next message shows that the ones before it were handled.
		await page.listen(3, OPEN, { id: "b" });
		resolve(true);
		changed();
		changed(OPEN, { id: "b" });
		await vi.waitFor(() =>
			expect(page.messages.at(-1)).toEqual({ type: "changed", id: 3 }),
		);
		expect(page.messages).toHaveLength(3);
	});
});

describe("telling of a change", () => {
	it("asks the plugin again, once for each reader and once for all visitors", async () => {
		const { connect, changed, allow, actors } = await start({
			limits: { checksAtOnce: 1 },
		});
		const pages = [
			await connect("ada"),
			await connect("ada"),
			await connect(),
			await connect(),
		];
		for (const page of pages) await page.listen(1);
		allow.mockClear();
		actors.length = 0;
		changed();
		for (const page of pages) {
			await vi.waitFor(() =>
				expect(page.messages.at(-1)).toEqual({ type: "changed", id: 1 }),
			);
		}
		expect(allow).toHaveBeenCalledTimes(2);
		expect(actors.map(({ kind }) => kind).sort()).toEqual([
			"anonymous",
			"user",
		]);
	});

	it("says nothing to somebody who may no longer know, and stops telling them", async () => {
		const { connect, changed, allow, topics } = await start();
		const page = await connect("ada");
		await page.listen(1);
		allow.mockResolvedValueOnce(false);
		changed();
		await vi.waitFor(() =>
			expect(page.messages.at(-1)).toEqual({
				type: "refused",
				id: 1,
				retry: false,
			}),
		);
		changed();
		expect(allow).toHaveBeenCalledTimes(2);

		// The same when the plugin was turned off.
		await page.listen(2);
		delete topics[OPEN];
		changed();
		await vi.waitFor(() =>
			expect(page.messages.at(-1)).toMatchObject({ type: "refused", id: 2 }),
		);
	});

	it("tells once more when something changed while the readers were asked", async () => {
		const { connect, changed, allow } = await start();
		const page = await connect("ada");
		await page.listen(1);
		const { promise, resolve } = Promise.withResolvers<boolean>();
		allow.mockReturnValueOnce(promise);
		changed();
		changed();
		changed();
		resolve(true);
		await vi.waitFor(() => expect(page.messages).toHaveLength(3));
		expect(allow).toHaveBeenCalledTimes(3);
	});

	it("does not tell a page that left while the plugin was asked", async () => {
		const { connect, changed, allow } = await start();
		const page = await connect("ada");
		await page.listen(1);
		const { promise, resolve } = Promise.withResolvers<boolean>();
		allow.mockReturnValueOnce(promise);
		changed();
		page.send({ type: "unsubscribe", id: 1 });
		await page.listen(2, OPEN, { id: "b" });
		resolve(true);
		expect(await page.listen(3, OPEN, { id: "c" })).toEqual({
			type: "ready",
			id: 3,
		});
		expect(page.messages).not.toContainEqual({ type: "changed", id: 1 });
	});

	it("tells every page when messages of the bus may have been lost", async () => {
		const { connect, resync } = await start();
		const page = await connect("ada");
		await page.listen(1);
		await page.listen(2, OPEN, { id: "b" });
		await resync();
		await vi.waitFor(() => expect(page.messages).toHaveLength(4));
		expect(page.messages.slice(2).map(({ id }) => id)).toEqual([1, 2]);
	});
});

describe("ending a live connection", () => {
	it.each([
		["a message that is not JSON", "{", CLOSE.protocol],
		["a message it does not know", { type: "shout", id: 1 }, CLOSE.protocol],
		["a binary message", Buffer.from("{}"), CLOSE.binary],
	])("ends on %s", async (_case, message, code) => {
		const { connect } = await start();
		const page = await connect("ada");
		page.send(message);
		await expect(page.closed).resolves.toBe(code);
	});

	it("ends when an id is used twice, and ignores what follows", async () => {
		const { connect } = await start();
		const page = await connect("ada");
		await page.listen(1);
		page.send({ type: "subscribe", id: 1, topic: OPEN, params: { id: "b" } });
		page.send({ type: "unsubscribe", id: 1 });
		await expect(page.closed).resolves.toBe(CLOSE.protocol);
	});

	it("ends when a page sends too much in a second, but not over a longer time", async () => {
		let now = 0;
		const { connect } = await start({
			limits: { messagesPerSecond: 2 },
			clock: () => now,
		});
		const page = await connect("ada");
		await page.listen(1);
		await page.listen(2);
		now = 1000;
		await page.listen(3);
		page.send({ type: "unsubscribe", id: 3 });
		page.send({ type: "unsubscribe", id: 2 });
		await expect(page.closed).resolves.toBe(CLOSE.busy);
	});

	it("ends when the user's access has ended, seen with a change and with the heartbeat", async () => {
		const { connect, changed, current } = await start({
			limits: { heartbeatSeconds: 0.064 },
			groupsRefreshSeconds: 1,
		});
		const page = await connect("ada");
		await page.listen(1);
		await vi.waitFor(() => expect(current).toHaveBeenCalledTimes(3));
		current.mockResolvedValue({ kind: "ended", reason: "rejected" });
		changed();
		await expect(page.closed).resolves.toBe(CLOSE.policy);

		current.mockResolvedValueOnce({ kind: "groups", groups: new Set() });
		const other = await connect("ben");
		await other.listen(1);
		await expect(other.closed).resolves.toBe(CLOSE.policy);
	});

	it("keeps a visitor who listens, and ends a connection that listens to nothing", async () => {
		const { connect } = await start({ limits: { heartbeatSeconds: 0.032 } });
		const listening = await connect();
		await listening.listen(1);
		const idle = await connect();
		await expect(idle.closed).resolves.toBe(CLOSE.normal);
		await new Promise((done) => setTimeout(done, 80));
		expect(listening.socket.readyState).toBe(WebSocket.OPEN);
	});

	it("ends when the heartbeat cannot check the session", async () => {
		const { connect, current, log } = await start({
			limits: { heartbeatSeconds: 0.064 },
		});
		const page = await connect("ada");
		await page.listen(1);
		current.mockRejectedValue(new Error("no database"));
		await expect(page.closed).resolves.toBe(CLOSE.failure);
		expect(log.error).toHaveBeenCalledOnce();
	});

	it("reports a socket that fails, here on a message that is too large", async () => {
		const { connect, log } = await start();
		const page = await connect("ada");
		page.send("x".repeat(LIVE_LIMITS.maxFrameBytes + 1));
		await page.closed;
		expect(log.warn).toHaveBeenCalledOnce();
	});

	it("closes all when the instance stops, so that the pages connect to another one", async () => {
		const { connect, live, unsubscribe, allow } = await start();
		const page = await connect("ada");
		const { promise, resolve } = Promise.withResolvers<boolean>();
		allow.mockReturnValueOnce(promise);
		page.send({ type: "subscribe", id: 1, topic: OPEN, params: { id: "a" } });
		await vi.waitFor(() => expect(allow).toHaveBeenCalled());
		live.drain();
		resolve(true);
		await expect(page.closed).resolves.toBe(CLOSE.draining);
		expect(unsubscribe).toHaveBeenCalledTimes(2);
		expect(page.messages).toEqual([]);
	});

	it("runs with the app's own limits and clock when none are given", () => {
		expect(() =>
			createLiveServer({
				bus: {
					subscribe: () => () => undefined,
					onResync: () => () => undefined,
				},
				groupsRefreshSeconds: 5,
			} as never),
		).not.toThrow();
	});
});

import { afterAll, describe, expect, it, vi } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import {
	startTcpProxy,
	type TcpProxy,
} from "../../../../tests/helpers/tcp-proxy.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import {
	BUS_APPLICATION_NAME,
	createPostgresBus,
	type PostgresBusOptions,
} from "./postgres.ts";
import { busMessageCounts, resetBusStats } from "./stats.ts";
import {
	BUS_PAYLOAD_LIMIT,
	BusPayloadError,
	type Bus,
	type BusMessage,
} from "./types.ts";

const database = await useTestDatabase();
const config = configFor(database);
const pool = connect(dbConnectionOptions(config.db), 4);
const buses: Bus[] = [];
const proxies: TcpProxy[] = [];
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

afterAll(async () => {
	await Promise.all(buses.map((bus) => bus.close()));
	await Promise.all(proxies.map((proxy) => proxy.close()));
	await pool.close();
});

function options(
	instanceId: string,
	extra: Partial<PostgresBusOptions> = {},
): PostgresBusOptions {
	return {
		instanceId,
		connection: dbConnectionOptions(config.db, "bus"),
		heartbeatIntervalSeconds: 0.2,
		heartbeatTimeoutSeconds: 1,
		queueUsageWarn: 0.5,
		...extra,
	};
}

async function start(
	instanceId: string,
	extra: Partial<PostgresBusOptions> = {},
	db = pool.db,
): Promise<Bus> {
	const bus = await createPostgresBus(options(instanceId, extra), {
		database: db,
		log,
	});
	buses.push(bus);
	return bus;
}

async function until(
	check: () => boolean | Promise<boolean>,
	timeout = 15_000,
) {
	const deadline = performance.now() + timeout;
	while (!(await check())) {
		if (performance.now() > deadline) throw new Error("Not in time");
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Messages received on `channel`, in order. */
function collect(bus: Bus, channel: "cache" | "collab" | "plugin" = "cache") {
	const messages: BusMessage[] = [];
	bus.subscribe(channel, (message) => messages.push(message));
	return messages;
}

describe("messages", () => {
	it("reach every instance, with the origin, and the sender itself", async () => {
		const a = await start("instance-a");
		const b = await start("instance-b");
		const atA = collect(a);
		const atB = collect(b);
		await a.publishNow("cache", "settings");
		await until(() => atA.length === 1 && atB.length === 1);
		expect(atB[0]).toEqual({
			channel: "cache",
			payload: "settings",
			origin: "instance-a",
			own: false,
		});
		expect(atA[0]).toMatchObject({ origin: "instance-a", own: true });
	});

	it("keep colons in the payload and stay on their own channel", async () => {
		const a = await start("instance-c");
		const cache = collect(a, "cache");
		const collab = collect(a, "collab");
		const plugin = collect(a, "plugin");
		await a.publishNow("collab", "room:1:v2");
		await until(() => collab.length === 1);
		await pause(100);
		expect(collab[0]!.payload).toBe("room:1:v2");
		expect(cache).toEqual([]);
		expect(plugin).toEqual([]);
	});

	it("are not delivered to a subscriber that has unsubscribed, or to ignoreOwn for its own", async () => {
		const a = await start("instance-d");
		const b = await start("instance-e");
		const seen: string[] = [];
		const stop = a.subscribe("cache", ({ payload }) =>
			seen.push(`a:${payload}`),
		);
		const ignoring: string[] = [];
		a.subscribe("cache", ({ payload }) => ignoring.push(payload), {
			ignoreOwn: true,
		});
		await a.publishNow("cache", "own");
		await b.publishNow("cache", "other");
		await until(() => seen.length === 2 && ignoring.length === 1);
		expect(ignoring).toEqual(["other"]);
		stop();
		await b.publishNow("cache", "later");
		await until(() => ignoring.length === 2);
		expect(seen).toEqual(["a:own", "a:other"]);
	});

	it("keep a failing subscriber from stopping the others", async () => {
		const a = await start("instance-f");
		a.subscribe("cache", () => {
			throw new Error("subscriber failed");
		});
		const messages = collect(a);
		await a.publishNow("cache", "x");
		await until(() => messages.length === 1);
		expect(log.error).toHaveBeenCalledWith(
			expect.objectContaining({ channel: "cache" }),
			"A bus subscriber failed",
		);
	});

	it("ignore a notification that does not come from a bus instance", async () => {
		const a = await start("instance-g");
		const messages = collect(a);
		// raw-sql: a malformed notification (no origin), as only a foreign sender would send.
		await database.sql.unsafe(
			`select pg_notify('tingbok_bus_cache', 'no origin')`,
		);
		await a.publishNow("cache", "ok");
		await until(() => messages.length === 1);
		expect(messages[0]!.payload).toBe("ok");
	});

	it("are counted per channel and direction", async () => {
		resetBusStats();
		const a = await start("instance-h");
		collect(a, "plugin");
		await a.publishNow("plugin", "enabled");
		// Every instance that listens (those of the tests before too) receives it.
		const plugin = () =>
			busMessageCounts().filter(({ channel }) => channel === "plugin");
		await until(() => plugin().some((c) => c.count === buses.length));
		expect(plugin()).toEqual([
			{ channel: "plugin", direction: "published", count: 1 },
			{ channel: "plugin", direction: "received", count: buses.length },
		]);
	});
});

describe("publish in a transaction", () => {
	it("delivers the messages of a committed transaction, in order", async () => {
		const a = await start("instance-i");
		const b = await start("instance-j");
		const atB = collect(b);
		await pool.db.transaction(async (tx) => {
			await a.publish(tx, "cache", "one");
			await a.publish(tx, "cache", "two");
			await pause(100);
			// Nothing is delivered before the commit.
			expect(atB).toEqual([]);
		});
		await until(() => atB.length === 2);
		expect(atB.map((m) => m.payload)).toEqual(["one", "two"]);
	});

	it("never delivers the message of a rolled-back transaction", async () => {
		const a = await start("instance-k");
		const b = await start("instance-l");
		const atB = collect(b);
		await expect(
			pool.db.transaction(async (tx) => {
				await a.publish(tx, "cache", "rolled-back");
				throw new Error("roll back");
			}),
		).rejects.toThrow("roll back");
		// A later message proves that delivery works and that the first one is not still on its way.
		await a.publishNow("cache", "after");
		await until(() => atB.length >= 1);
		await pause(200);
		expect(atB.map((m) => m.payload)).toEqual(["after"]);
	});
});

describe("payload limit", () => {
	it("accepts 7000 bytes and rejects more, counted in UTF-8 bytes", async () => {
		const a = await start("instance-m");
		const messages = collect(a);
		await a.publishNow("cache", "x".repeat(BUS_PAYLOAD_LIMIT));
		await until(() => messages.length === 1);
		expect(messages[0]!.payload).toHaveLength(BUS_PAYLOAD_LIMIT);

		await expect(
			a.publishNow("cache", "x".repeat(BUS_PAYLOAD_LIMIT + 1)),
		).rejects.toBeInstanceOf(BusPayloadError);
		// 3501 two-byte characters are 7002 bytes.
		await expect(a.publishNow("cache", "ä".repeat(3501))).rejects.toThrow(
			"at most 7000 bytes; this one has 7002",
		);
		await pool.db.transaction(async (tx) => {
			await expect(
				a.publish(tx, "cache", "y".repeat(BUS_PAYLOAD_LIMIT + 1)),
			).rejects.toBeInstanceOf(BusPayloadError);
		});
	});
});

describe("health", () => {
	it("reports a connected bus with its heartbeat and the queue usage", async () => {
		const a = await start("instance-n");
		await until(() => a.health().lastHeartbeatAt !== null);
		await until(() => a.health().queueUsage !== null);
		const health = a.health();
		expect(health).toMatchObject({ state: "connected", reconnects: 0 });
		expect(health.heartbeatRoundTripMs).toBeGreaterThanOrEqual(0);
		expect(health.queueUsage).toBeGreaterThanOrEqual(0);
		expect(health.queueUsage).toBeLessThan(0.5);
	});

	it("is degraded, with one warning, while the queue usage is at the limit", async () => {
		let usage = 0.9;
		const delegating = new Proxy(pool.db, {
			get(target, property, receiver) {
				if (property !== "execute")
					return Reflect.get(target, property, receiver);
				return (query: { queryChunks: unknown[] }) => {
					const text = query.queryChunks
						.flatMap((chunk) => (chunk as { value?: string[] }).value ?? [])
						.join("");
					return text.includes("pg_notification_queue_usage")
						? Promise.resolve([{ usage }])
						: target.execute(query as never);
				};
			},
		});
		log.warn.mockClear();
		const a = await start("instance-o", {}, delegating);
		await until(() => a.health().queueUsage === 0.9);
		expect(a.health().state).toBe("degraded");
		await pause(500);
		expect(
			log.warn.mock.calls.filter(([, message]) =>
				String(message).includes("notification queue is filling up"),
			),
		).toHaveLength(1);
		usage = 0.1;
		await until(() => a.health().state === "connected");
	});

	it("keeps going when the queue usage or the heartbeat cannot be sent", async () => {
		const failing = new Proxy(pool.db, {
			get(target, property, receiver) {
				if (property !== "execute")
					return Reflect.get(target, property, receiver);
				return () => Promise.reject(new Error("pool down"));
			},
		});
		log.warn.mockClear();
		const a = await start("instance-p", {}, failing);
		await until(() =>
			log.warn.mock.calls.some(
				([, m]) => m === "The bus could not read the queue usage",
			),
		);
		expect(log.warn).toHaveBeenCalledWith(
			expect.anything(),
			"The bus could not send its heartbeat",
		);
		expect(a.health().queueUsage).toBeNull();
	});
});

describe("resync", () => {
	it("runs a handler once soon after it is added, and logs a failing one", async () => {
		const a = await start("instance-q");
		const first = vi.fn();
		const stop = a.onResync(first);
		await until(() => first.mock.calls.length === 1);
		await pause(100);
		expect(first).toHaveBeenCalledOnce();
		stop();

		a.onResync(() => Promise.reject(new Error("catch-up failed")));
		await until(() =>
			log.error.mock.calls.some(([, m]) => m === "A bus resync handler failed"),
		);
	});

	it("runs again after the connection is terminated, and messages flow again", async () => {
		const a = await start("instance-r");
		const b = await start("instance-s");
		const resync = vi.fn();
		a.onResync(resync);
		await until(() => resync.mock.calls.length === 1);

		// raw-sql: ends this database's bus connections, as a failover or a restart would.
		await database.sql.unsafe(
			`select pg_terminate_backend(pid) from pg_stat_activity where application_name = '${BUS_APPLICATION_NAME}' and datname = current_database()`,
		);
		await until(() => resync.mock.calls.length >= 2);
		expect(a.health().reconnects).toBeGreaterThanOrEqual(1);

		const atA = collect(a);
		await until(async () => {
			await b.publishNow("cache", "after-failover");
			return atA.length > 0;
		});
		expect(atA[0]!.payload).toBe("after-failover");
		await until(() => a.health().state === "connected");
	});

	it("detects a connection that silently stops, reconnects once traffic returns and resyncs", async () => {
		const proxy = await startTcpProxy({
			host: config.db.host,
			port: config.db.port,
		});
		proxies.push(proxy);
		const a = await start("instance-t", {
			connection: {
				...dbConnectionOptions(config.db, "bus"),
				host: "127.0.0.1",
				port: proxy.port,
			},
		});
		const b = await start("instance-u");
		const resync = vi.fn();
		a.onResync(resync);
		await until(() => resync.mock.calls.length === 1);
		await until(() => a.health().lastHeartbeatAt !== null);

		proxy.blackhole();
		// No error, no close: only the missing heartbeat shows it, within the timeout.
		await until(() => a.health().state === "disconnected", 5000);
		expect(resync).toHaveBeenCalledTimes(1);
		// A handler added while disconnected waits for the reconnect instead of running at once.
		const late = vi.fn();
		a.onResync(late);
		await pause(50);
		expect(late).not.toHaveBeenCalled();

		proxy.restore();
		await until(() => resync.mock.calls.length === 2);
		await until(() => late.mock.calls.length === 1);
		await until(() => a.health().state === "connected");
		expect(a.health().reconnects).toBe(1);

		const atA = collect(a);
		await b.publishNow("cache", "after-blackhole");
		await until(() => atA.length === 1);
		expect(log.warn).toHaveBeenCalledWith(
			{ timeoutSeconds: 1 },
			"No bus heartbeat came back in time; the connection is closed and opened again",
		);
	});

	it("reports a lost connection at once, not only after the heartbeat timeout, and logs it once", async () => {
		const proxy = await startTcpProxy({
			host: config.db.host,
			port: config.db.port,
		});
		proxies.push(proxy);
		const own = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
		const a = await createPostgresBus(
			options("instance-lost", {
				connection: {
					...dbConnectionOptions(config.db, "bus"),
					host: "127.0.0.1",
					port: proxy.port,
				},
				heartbeatTimeoutSeconds: 60,
			}),
			{ database: pool.db, log: own },
		);
		buses.push(a);
		const resync = vi.fn();
		a.onResync(resync);
		await until(() => resync.mock.calls.length === 1);
		expect(a.health().state).toBe("connected");

		// The connection breaks, and every attempt to reconnect fails too.
		proxy.blackhole();
		proxy.reset();
		await until(() => a.health().state === "disconnected", 5000);
		for (let attempt = 0; attempt < 10; attempt++) {
			await pause(100);
			proxy.reset();
		}
		expect(own.warn.mock.calls).toEqual([
			[
				{ err: expect.any(Error) },
				"The bus lost its connection; it is opened again",
			],
		]);

		proxy.restore();
		proxy.reset();
		await until(() => a.health().state === "connected");
		await until(() => resync.mock.calls.length === 2);
		expect(a.health().reconnects).toBe(1);
	});

	it("logs an unexpected failure of a heartbeat round and keeps beating", async () => {
		let broken = false;
		const bus = await createPostgresBus(options("instance-y"), {
			database: pool.db,
			log,
			clock: () => {
				if (broken) throw new Error("clock failed");
				return Temporal.Now.instant();
			},
		});
		buses.push(bus);
		log.error.mockClear();
		broken = true;
		await until(() =>
			log.error.mock.calls.some(([, m]) => m === "The bus heartbeat failed"),
		);
		broken = false;
		const messages = collect(bus);
		await bus.publishNow("cache", "still-works");
		await until(() => messages.length === 1);
	});

	it("stops beating when closed while a heartbeat is being sent", async () => {
		const own = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
		let sending = false;
		const slow = new Proxy(pool.db, {
			get(target, property, receiver) {
				if (property !== "execute")
					return Reflect.get(target, property, receiver);
				return async (query: unknown) => {
					sending = true;
					await pause(300);
					return target.execute(query as never);
				};
			},
		});
		const bus = await createPostgresBus(options("instance-z"), {
			database: slow,
			log: own,
		});
		await until(() => sending);
		await bus.close();
		await pause(600);
		expect(own.warn).not.toHaveBeenCalled();
		expect(own.error).not.toHaveBeenCalled();
	});

	it("tries again while the database cannot be reached", async () => {
		const proxy = await startTcpProxy({
			host: config.db.host,
			port: config.db.port,
		});
		proxies.push(proxy);
		const own = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
		const a = await createPostgresBus(
			options("instance-v", {
				connection: {
					...dbConnectionOptions(config.db, "bus"),
					host: "127.0.0.1",
					port: proxy.port,
				},
			}),
			{ database: pool.db, log: own },
		);
		buses.push(a);
		proxy.blackhole();
		// The first reconnect attempts hang until the connect timeout and fail.
		await until(() =>
			own.warn.mock.calls.some(
				([, m]) => m === "The bus could not reconnect; it will try again",
			),
		);
		expect(a.health().state).toBe("disconnected");
		proxy.restore();
		await until(() => a.health().state === "connected");
	});
});

describe("starting and stopping", () => {
	it("rejects when the connection cannot be made", async () => {
		const proxy = await startTcpProxy({
			host: config.db.host,
			port: config.db.port,
		});
		const port = proxy.port;
		await proxy.close();
		await expect(
			createPostgresBus(
				options("instance-w", {
					connection: {
						...dbConnectionOptions(config.db, "bus"),
						host: "127.0.0.1",
						port,
					},
				}),
				{ database: pool.db, log },
			),
		).rejects.toThrow();
	});

	it("closes its connection on close() and reports itself disconnected", async () => {
		const connections = async () =>
			(
				await database.sql.unsafe(
					`select count(*)::int as n from pg_stat_activity where application_name = '${BUS_APPLICATION_NAME}' and datname = current_database()`,
				)
			)[0]!.n as number;
		// The buses of the earlier tests are closed first: a bus whose connection was terminated
		// reconnects on its own, and that would move the count while this test measures it.
		await Promise.all(buses.map((bus) => bus.close()));
		await until(async () => (await connections()) === 0);
		const before = await connections();
		const a = await createPostgresBus(options("instance-x"), {
			database: pool.db,
			log,
		});
		expect(await connections()).toBe(before + 1);
		await a.close();
		expect(a.health().state).toBe("disconnected");
		await until(async () => (await connections()) === before);
	});
});

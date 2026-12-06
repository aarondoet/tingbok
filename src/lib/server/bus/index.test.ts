import { afterEach, describe, expect, it, vi } from "vitest";
import type { Config } from "../config.ts";
import {
	bus,
	busIfStarted,
	cached,
	checkBus,
	createBus,
	startBus,
	stopBus,
} from "./index.ts";
import type { Bus, BusHealth } from "./types.ts";

const createPostgresBus = vi.hoisted(() => vi.fn());
vi.mock("./postgres.ts", () => ({ createPostgresBus }));
vi.mock("../db/index.ts", () => ({ db: () => "pool" }));

const config = {
	instanceId: "instance-1",
	db: {
		host: "db",
		port: 5432,
		database: "tingbok",
		user: "tingbok",
		password: { reveal: () => "pw" },
		ssl: "off",
		bus: { host: "bus-db", port: 6543 },
	},
	bus: {
		heartbeatIntervalSeconds: 5,
		heartbeatTimeoutSeconds: 15,
		queueUsageWarn: 0.5,
	},
} as unknown as Config;

const log = { fatal: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };

function fakeBus(health: Partial<BusHealth> = {}) {
	const fake = {
		health: vi.fn(() => ({
			state: "connected",
			lastHeartbeatAt: null,
			heartbeatRoundTripMs: 2,
			reconnects: 1,
			queueUsage: 0.1,
			...health,
		})),
		subscribe: vi.fn(() => () => {}),
		onResync: vi.fn(() => () => {}),
		close: vi.fn(async () => {}),
	};
	return fake as unknown as Bus & typeof fake;
}

afterEach(async () => {
	await stopBus();
	vi.clearAllMocks();
});

describe("createBus", () => {
	it("connects the PostgreSQL bus with the bus host and port, the heartbeat settings and the pool", async () => {
		const created = fakeBus();
		createPostgresBus.mockResolvedValue(created);
		expect(await createBus(config, { log })).toBe(created);
		expect(createPostgresBus).toHaveBeenCalledWith(
			{
				instanceId: "instance-1",
				connection: {
					host: "bus-db",
					port: 6543,
					database: "tingbok",
					username: "tingbok",
					password: "pw",
					ssl: false,
				},
				heartbeatIntervalSeconds: 5,
				heartbeatTimeoutSeconds: 15,
				queueUsageWarn: 0.5,
			},
			{ database: "pool", log },
		);
	});

	it("uses the given pool and the server logger by default", async () => {
		createPostgresBus.mockResolvedValue(fakeBus());
		await createBus(config, { database: "other" as never });
		expect(createPostgresBus.mock.calls[0]![1]).toMatchObject({
			database: "other",
		});
		expect(createPostgresBus.mock.calls[0]![1].log).toBeDefined();
	});
});

describe("the instance's bus", () => {
	it("is unavailable before startBus(), and reported as unknown", () => {
		expect(() => bus()).toThrow("The bus was used before startBus()");
		expect(() => cached("k", async () => 1, { invalidatedBy: "t" })).toThrow(
			"The bus was used before startBus()",
		);
		expect(busIfStarted()).toBeUndefined();
		expect(checkBus()).toEqual({ status: "unknown" });
	});

	it("is available after startBus(), with a cache on it, and closed by stopBus()", async () => {
		const started = fakeBus();
		createPostgresBus.mockResolvedValue(started);
		await startBus(config, { log });
		expect(bus()).toBe(started);
		expect(busIfStarted()).toBe(started);
		expect(log.info).toHaveBeenCalledWith("The bus is connected");
		const loader = vi.fn(async () => "value");
		expect(await cached("k", loader, { invalidatedBy: "t" })).toBe("value");
		expect(await cached("k", loader, { invalidatedBy: "t" })).toBe("value");
		expect(loader).toHaveBeenCalledOnce();

		await stopBus();
		expect(started.close).toHaveBeenCalledOnce();
		expect(busIfStarted()).toBeUndefined();
	});

	it("stops without a started bus", async () => {
		await expect(stopBus()).resolves.toBeUndefined();
	});

	it("ends the process, saying why, when the bus cannot connect", async () => {
		const failure = new Error("connection refused");
		createPostgresBus.mockRejectedValue(failure);
		const exit = vi.fn(() => {
			throw new Error("exit");
		});
		await expect(
			startBus(config, { log, exit: exit as never }),
		).rejects.toThrow("exit");
		expect(exit).toHaveBeenCalledWith(1);
		expect(log.fatal).toHaveBeenCalledWith(
			{ err: failure },
			expect.stringContaining("not a transaction pooler"),
		);
		expect(busIfStarted()).toBeUndefined();
	});
});

describe("checkBus", () => {
	async function checkWith(health: Partial<BusHealth>) {
		createPostgresBus.mockResolvedValue(fakeBus(health));
		await startBus(config, { log });
		return checkBus();
	}

	it("is ok while connected, with the numbers and no instant", async () => {
		expect(await checkWith({})).toEqual({
			status: "ok",
			reconnects: 1,
			queueUsage: 0.1,
			heartbeatRoundTripMs: 2,
		});
	});

	it("is degraded under queue pressure and fails when disconnected", async () => {
		expect(
			await checkWith({ state: "degraded", queueUsage: 0.8 }),
		).toMatchObject({ status: "degraded", queueUsage: 0.8 });
		await stopBus();
		expect(await checkWith({ state: "disconnected" })).toMatchObject({
			status: "fail",
		});
	});
});

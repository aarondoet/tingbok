/**
 * The instance's bus (SPEC §10.2). `createBus` is the only place that picks the transport; all
 * other code uses the `Bus` interface from here and never imports `postgres.ts` (lint rule). At
 * startup the instance connects the bus on its own dedicated connection and fails fast when it
 * cannot.
 */
import { dbConnectionOptions, type Config } from "../config.ts";
import type { Database } from "../db/client.ts";
import { db } from "../db/index.ts";
import { type Logger, logger } from "../log.ts";
import { type BusCache, type CachedOptions, createBusCache } from "./cache.ts";
import { createPostgresBus } from "./postgres.ts";
import type { Bus } from "./types.ts";

export {
	BUS_CHANNELS,
	BUS_PAYLOAD_LIMIT,
	BusPayloadError,
	type Bus,
	type BusChannel,
	type BusHealth,
	type BusMessage,
} from "./types.ts";
export { CACHE_TTL, createBusCache, type BusCache } from "./cache.ts";
export { busMessageCounts, type BusMessageCount } from "./stats.ts";

type CreateDeps = {
	/** The app's pool, for `publishNow` and the queue usage (default: the instance's pool). */
	database?: Database;
	log?: Pick<Logger, "info" | "warn" | "error">;
};

/**
 * Connects a bus of the configured transport. Resolves when it is listening; rejects when the
 * connection cannot be made.
 */
export function createBus(
	config: Pick<Config, "instanceId" | "db" | "bus">,
	{ database = db(), log = logger }: CreateDeps = {},
): Promise<Bus> {
	return createPostgresBus(
		{
			instanceId: config.instanceId,
			connection: dbConnectionOptions(config.db, "bus"),
			heartbeatIntervalSeconds: config.bus.heartbeatIntervalSeconds,
			heartbeatTimeoutSeconds: config.bus.heartbeatTimeoutSeconds,
			queueUsageWarn: config.bus.queueUsageWarn,
		},
		{ database, log },
	);
}

let current: { bus: Bus; cache: BusCache } | undefined;

type StartOptions = {
	exit?: (code: number) => never;
	log?: Pick<Logger, "fatal" | "info" | "warn" | "error">;
};

/**
 * Connects this instance's bus. When it cannot, it logs why and ends the process with code 1, like
 * the database and the job queue do.
 */
export async function startBus(
	config: Config,
	{ exit = process.exit, log = logger }: StartOptions = {},
): Promise<void> {
	try {
		const bus = await createBus(config, { log });
		current = { bus, cache: createBusCache(bus) };
		log.info("The bus is connected");
	} catch (error) {
		log.fatal(
			{ err: error },
			"Could not connect the bus; check DB_BUS_HOST and DB_BUS_PORT: the bus needs a direct database connection, not a transaction pooler",
		);
		return exit(1);
	}
}

/** The instance's bus. */
export function bus(): Bus {
	if (!current) throw new Error("The bus was used before startBus()");
	return current.bus;
}

/** The instance's bus, or undefined before `startBus()` (for code that also runs without one). */
export function busIfStarted(): Bus | undefined {
	return current?.bus;
}

/** `cached()` on the instance's bus: see `BusCache.cached`. */
export function cached<T>(
	key: string,
	loader: () => Promise<T>,
	options: CachedOptions,
): Promise<T> {
	if (!current) throw new Error("The bus was used before startBus()");
	return current.cache.cached(key, loader, options);
}

/** The readiness answer for the bus: `unknown` before it started on this instance. */
export type BusCheck =
	| ({ status: "ok" | "degraded" | "fail" } & BusHealthSummary)
	| { status: "unknown" };

type BusHealthSummary = {
	reconnects: number;
	queueUsage: number | null;
	heartbeatRoundTripMs: number | null;
};

/**
 * Readiness of the bus on this instance. `fail`: no heartbeat came back in time. `degraded` (the
 * notification queue is filling up) keeps the instance ready, because the queue is shared by the
 * whole database and failing on it would take every instance out of rotation at once.
 */
export function checkBus(): BusCheck {
	if (!current) return { status: "unknown" };
	const health = current.bus.health();
	const { state, reconnects, queueUsage, heartbeatRoundTripMs } = health;
	return {
		status:
			state === "connected" ? "ok" : state === "degraded" ? "degraded" : "fail",
		reconnects,
		queueUsage,
		heartbeatRoundTripMs,
	};
}

/** Closes the bus connection (shutdown and tests). */
export async function stopBus(): Promise<void> {
	const instance = current;
	current = undefined;
	instance?.cache.close();
	await instance?.bus.close();
}

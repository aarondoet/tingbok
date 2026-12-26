/**
 * The bus over PostgreSQL LISTEN/NOTIFY: the only file that knows the transport. One dedicated
 * connection per instance listens on one PostgreSQL channel per bus channel and on a private
 * heartbeat channel; it runs nothing else and never opens a transaction, so it cannot hold back the
 * notification queue. Messages are sent with `pg_notify` on the caller's transaction (`publish`:
 * delivered only on commit) or on the pool (`publishNow`).
 *
 * Wire format: `<origin instance id>:<payload>`. Instance ids contain no `:`.
 *
 * Liveness: a heartbeat travels through this connection every interval. Without one coming back
 * for the timeout, the connection counts as dead and is closed and opened again. A connection error
 * counts at once, and postgres.js reconnects by itself. Either way every `onResync` handler runs once
 * the listening is back.
 */
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import postgres, { type Sql } from "postgres";
import { Temporal } from "#lib/time/temporal.ts";
import type { DbConnectionOptions } from "../config.ts";
import type { Database, Transaction } from "../db/client.ts";
import type { Logger } from "../log.ts";
import { recordBusMessage } from "./stats.ts";
import {
	BUS_CHANNELS,
	type Bus,
	type BusChannel,
	type BusHealth,
	type BusMessage,
	checkPayload,
} from "./types.ts";

export type PostgresBusOptions = {
	/** This instance's id: the origin of its messages. */
	instanceId: string;
	/** The bus connection (`dbConnectionOptions(config.db, "bus")`). */
	connection: DbConnectionOptions;
	heartbeatIntervalSeconds: number;
	heartbeatTimeoutSeconds: number;
	queueUsageWarn: number;
};

export type PostgresBusDeps = {
	/** The app's pool: sends `publishNow` messages and samples the notification queue. */
	database: Database;
	log: Pick<Logger, "info" | "warn" | "error">;
	clock?: () => Temporal.Instant;
};

/** The `application_name` of the bus connection, to recognise it in `pg_stat_activity`. */
export const BUS_APPLICATION_NAME = "tingbok-bus";

const channelName = (channel: BusChannel) => `tingbok_bus_${channel}`;

type Subscriber = {
	handler: (message: BusMessage) => void;
	ignoreOwn: boolean;
};

/** Connects, starts listening and the heartbeat, and resolves once listening. */
export async function createPostgresBus(
	options: PostgresBusOptions,
	deps: PostgresBusDeps,
): Promise<Bus> {
	const { instanceId, connection, queueUsageWarn } = options;
	const { database, log } = deps;
	const clock = deps.clock ?? (() => Temporal.Now.instant());
	const intervalMs = options.heartbeatIntervalSeconds * 1000;
	const timeoutMs = options.heartbeatTimeoutSeconds * 1000;
	// A channel of this instance alone; names are at most 63 bytes, an instance id may be longer.
	const heartbeatChannel = `tingbok_bus_hb_${createHash("sha256").update(instanceId).digest("hex").slice(0, 16)}`;

	const subscribers = new Map<BusChannel, Set<Subscriber>>(
		BUS_CHANNELS.map((channel) => [channel, new Set()]),
	);
	const resyncHandlers = new Set<() => void | Promise<void>>();

	let client: Sql | undefined;
	let listening = false;
	let everListened = false;
	let closed = false;
	let timer: NodeJS.Timeout | undefined;
	/** The last proof that the connection works: it started listening, or a heartbeat came back. */
	let aliveAt = clock();
	let lastHeartbeatAt: Temporal.Instant | null = null;
	let roundTripMs: number | null = null;
	let reconnects = 0;
	let queueUsage: number | null = null;
	let tick: Promise<void> = Promise.resolve();

	function runResync(handler: () => void | Promise<void>): void {
		void (async () => {
			try {
				await handler();
			} catch (error) {
				log.error({ err: error }, "A bus resync handler failed");
			}
		})();
	}

	/** The listening started, first or again: a reconnect lets every handler catch up. */
	function onListening(): void {
		listening = true;
		aliveAt = clock();
		if (everListened) {
			reconnects += 1;
			log.info({ reconnects }, "The bus reconnected");
		}
		everListened = true;
		for (const handler of [...resyncHandlers]) runResync(handler);
	}

	/** The connection broke, or an attempt to listen again failed: only the first one is news. */
	function onLost(error: Error): void {
		if (!listening) return;
		listening = false;
		log.warn({ err: error }, "The bus lost its connection; it is opened again");
	}

	function receive(channel: BusChannel, raw: string): void {
		const colon = raw.indexOf(":");
		if (colon < 0) return;
		const origin = raw.slice(0, colon);
		const message: BusMessage = {
			channel,
			payload: raw.slice(colon + 1),
			origin,
			own: origin === instanceId,
		};
		recordBusMessage(channel, "received");
		for (const { handler, ignoreOwn } of [...subscribers.get(channel)!]) {
			if (ignoreOwn && message.own) continue;
			try {
				handler(message);
			} catch (error) {
				log.error({ err: error, channel }, "A bus subscriber failed");
			}
		}
	}

	/** The payload of a heartbeat is the instant it was sent, in epoch milliseconds. */
	function receiveHeartbeat(sentAt: string): void {
		const now = clock();
		lastHeartbeatAt = now;
		aliveAt = now;
		roundTripMs = now.epochMilliseconds - Number(sentAt);
	}

	/** Opens a connection and listens on every channel; the heartbeat channel last, as the anchor. */
	async function open(): Promise<void> {
		const next = postgres({
			...connection,
			max: 1,
			connect_timeout: options.heartbeatTimeoutSeconds,
			connection: { TimeZone: "UTC", application_name: BUS_APPLICATION_NAME },
		});
		try {
			for (const channel of BUS_CHANNELS) {
				await next.listen(channelName(channel), (raw) => receive(channel, raw));
			}
			// The last LISTEN of a (re)connection: its callback means all channels listen again.
			await next.listen(
				heartbeatChannel,
				receiveHeartbeat,
				onListening,
				onLost,
			);
		} catch (error) {
			await Promise.allSettled([next.end({ timeout: 0 })]);
			throw error;
		}
		client = next;
	}

	/** Closes a connection that stopped answering and opens a new one. */
	async function reopen(): Promise<void> {
		listening = false;
		const old = client;
		client = undefined;
		log.warn(
			{ timeoutSeconds: options.heartbeatTimeoutSeconds },
			"No bus heartbeat came back in time; the connection is closed and opened again",
		);
		// A connection that stopped answering may fail to close; either way it is gone.
		await Promise.allSettled([old?.end({ timeout: 0 })]);
		try {
			await open();
		} catch (error) {
			log.warn(
				{ err: error },
				"The bus could not reconnect; it will try again",
			);
		}
	}

	function silentForMs(now: Temporal.Instant): number {
		return now.since(aliveAt).total("milliseconds");
	}

	/** Whether the connection listens and its last sign of life is within the timeout. */
	function isAlive(): boolean {
		return listening && silentForMs(clock()) < timeoutMs;
	}

	async function sampleQueue(): Promise<void> {
		try {
			// raw-sql: the notification queue's usage is available only through this function.
			const rows = await database.execute<{ usage: number }>(
				sql`select pg_notification_queue_usage() as usage`,
			);
			const usage = Number(rows[0]?.usage);
			const wasDegraded = queueUsage !== null && queueUsage >= queueUsageWarn;
			queueUsage = usage;
			if (usage >= queueUsageWarn && !wasDegraded) {
				log.warn(
					{ queueUsage: usage },
					"The database's notification queue is filling up; a session that listens and stays in a long transaction holds it back",
				);
			}
		} catch (error) {
			log.warn({ err: error }, "The bus could not read the queue usage");
		}
	}

	async function beat(): Promise<void> {
		if (!client || silentForMs(clock()) >= timeoutMs) {
			await reopen();
			if (!client) return;
		}
		try {
			await notify(
				database,
				heartbeatChannel,
				String(clock().epochMilliseconds),
			);
		} catch (error) {
			log.warn({ err: error }, "The bus could not send its heartbeat");
		}
		await sampleQueue();
	}

	function schedule(): void {
		if (closed) return;
		timer = setTimeout(() => {
			tick = beat()
				.catch((error: unknown) =>
					log.error({ err: error }, "The bus heartbeat failed"),
				)
				.finally(schedule);
		}, intervalMs);
		timer.unref();
	}

	function notify(
		executor: Database | Transaction,
		channel: string,
		payload: string,
	): Promise<unknown> {
		// raw-sql: pg_notify, the transport's send; `publish` runs it on the caller's transaction.
		return executor.execute(sql`select pg_notify(${channel}, ${payload})`);
	}

	async function send(
		executor: Database | Transaction,
		channel: BusChannel,
		payload: string,
	): Promise<void> {
		checkPayload(payload);
		await notify(executor, channelName(channel), `${instanceId}:${payload}`);
		recordBusMessage(channel, "published");
	}

	await open();
	schedule();

	return {
		publish: (tx, channel, payload) => send(tx, channel, payload),
		publishNow: (channel, payload) => send(database, channel, payload),
		subscribe(channel, handler, { ignoreOwn = false } = {}) {
			const subscriber: Subscriber = { handler, ignoreOwn };
			subscribers.get(channel)!.add(subscriber);
			return () => void subscribers.get(channel)!.delete(subscriber);
		},
		onResync(handler) {
			resyncHandlers.add(handler);
			if (isAlive()) queueMicrotask(() => runResync(handler));
			return () => void resyncHandlers.delete(handler);
		},
		health(): BusHealth {
			const dead = !listening || silentForMs(clock()) >= timeoutMs;
			const state = dead
				? "disconnected"
				: queueUsage !== null && queueUsage >= queueUsageWarn
					? "degraded"
					: "connected";
			return {
				state,
				lastHeartbeatAt,
				heartbeatRoundTripMs: roundTripMs,
				reconnects,
				queueUsage,
			};
		},
		async close() {
			closed = true;
			clearTimeout(timer);
			await tick;
			listening = false;
			const old = client;
			client = undefined;
			await old?.end({ timeout: 5 });
		},
	};
}

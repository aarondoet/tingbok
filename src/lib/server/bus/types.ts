/**
 * The bus between instances: best-effort signalling that never carries data a receiver cannot
 * fetch from the database. Everything outside this directory uses only these types; the transport
 * (v1: PostgreSQL LISTEN/NOTIFY, `postgres.ts`) is an implementation detail.
 */
import type { Temporal } from "#lib/time/temporal.ts";
import type { Transaction } from "../db/client.ts";

/**
 * `cache`: invalidations; `collab`: collaboration rooms; `plugin`: plugin enable and disable; `plugin-events`:
 * a plugin's event waits for the relay; `live`: something changed that open pages may show (ADR 0086).
 */
export type BusChannel =
	"cache" | "collab" | "plugin" | "plugin-events" | "live";

export const BUS_CHANNELS: readonly BusChannel[] = [
	"cache",
	"collab",
	"plugin",
	"plugin-events",
	"live",
];

/** The most bytes (UTF-8) a payload may have; the strictest transport limit minus the envelope. */
export const BUS_PAYLOAD_LIMIT = 7000;

export interface BusMessage {
	channel: BusChannel;
	payload: string;
	/** The instance that sent it. */
	origin: string;
	/** Whether this instance sent it. */
	own: boolean;
}

export interface BusHealth {
	/** `degraded`: connected but under pressure; `disconnected`: no heartbeat came back in time. */
	state: "connected" | "degraded" | "disconnected";
	lastHeartbeatAt: Temporal.Instant | null;
	heartbeatRoundTripMs: number | null;
	/** How often the connection was re-established since the first connect. */
	reconnects: number;
	/** 0..1 where the transport has a shared queue, else null. */
	queueUsage: number | null;
}

export interface Bus {
	/** Delivered only if `tx` commits. Rejects a payload over `BUS_PAYLOAD_LIMIT` bytes. */
	publish(tx: Transaction, channel: BusChannel, payload: string): Promise<void>;
	/** Outside a transaction; for ephemeral data only (awareness). */
	publishNow(channel: BusChannel, payload: string): Promise<void>;
	/** `ignoreOwn`: skip messages this instance sent. Returns the unsubscribe function. */
	subscribe(
		channel: BusChannel,
		handler: (message: BusMessage) => void,
		options?: { ignoreOwn?: boolean },
	): () => void;
	/**
	 * Runs `handler` after the first connect and after every reconnect: it re-reads versioned state,
	 * because messages may have been lost. A handler added to a bus that is already connected also
	 * runs once, soon after it is added.
	 */
	onResync(handler: () => void | Promise<void>): () => void;
	health(): BusHealth;
	close(): Promise<void>;
}

/** A payload the bus refuses to send. */
export class BusPayloadError extends Error {
	constructor(readonly bytes: number) {
		super(
			`A bus payload may have at most ${BUS_PAYLOAD_LIMIT} bytes; this one has ${bytes}`,
		);
		this.name = "BusPayloadError";
	}
}

/** Throws a `BusPayloadError` for a payload over the limit. */
export function checkPayload(payload: string): void {
	const bytes = Buffer.byteLength(payload, "utf8");
	if (bytes > BUS_PAYLOAD_LIMIT) throw new BusPayloadError(bytes);
}

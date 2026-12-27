/**
 * One live connection (ADR 0086): the JSON messages of one page. The page names the topics it listens to, each with
 * an id of its own, and gets back `ready` (it listens from now on), `changed`, or `refused`.
 */
import type { RawData, WebSocket } from "ws";
import * as v from "valibot";
import type { Logger } from "../log.ts";
import { CLOSE } from "../ws/close.ts";
import { startHeartbeat } from "../ws/heartbeat.ts";
import type { Channels, Listener } from "./channels.ts";
import type { LiveLimits } from "./limits.ts";
import type { Reader } from "./readers.ts";

const messageId = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const clientMessage = v.variant("type", [
	v.object({
		type: v.literal("subscribe"),
		id: messageId,
		topic: v.string(),
		params: v.unknown(),
	}),
	v.object({ type: v.literal("unsubscribe"), id: messageId }),
]);

/** What the server sends. `retry`: the plugin could not answer, so asking again later may help. */
export type ServerMessage =
	| { type: "ready" | "changed"; id: number }
	| { type: "refused"; id: number; retry: boolean };

export type LiveConnectionDeps = {
	channels: Channels;
	/** Whether the reader's access still stands; their groups are refreshed when they are due. */
	stillIn(reader: Reader): Promise<boolean>;
	clock(): number;
	limits: LiveLimits;
	log: Pick<Logger, "warn" | "error">;
	/** Called once, when the connection has ended. */
	onEnded(connection: LiveConnection): void;
};

export class LiveConnection {
	/** The topics by the id the page gave them; one that is still being checked is in here too. */
	readonly #listeners = new Map<number, Listener>();
	readonly #stopHeartbeat: () => void;
	#ended = false;
	#windowStart = Number.NEGATIVE_INFINITY;
	#windowCount = 0;

	constructor(
		private readonly socket: WebSocket,
		readonly reader: Reader,
		private readonly deps: LiveConnectionDeps,
	) {
		socket.on("message", (data: RawData, isBinary: boolean) =>
			this.#receive(data, isBinary),
		);
		socket.on("close", () => this.#finish());
		socket.on("error", (err: Error) =>
			deps.log.warn({ err }, "A live connection failed"),
		);
		this.#stopHeartbeat = startHeartbeat(
			socket,
			deps.limits.heartbeatSeconds * 1000,
			() => this.#check(),
		);
	}

	close(code: number, reason: string): void {
		this.socket.close(code, reason);
		this.#finish();
	}

	#send(message: ServerMessage): void {
		// A socket that has closed meanwhile drops the message.
		this.socket.send(JSON.stringify(message));
	}

	#receive(data: RawData, isBinary: boolean): void {
		if (this.#ended) return;
		if (isBinary) return this.close(CLOSE.binary, "text-frames-only");
		if (!this.#takeSlot()) return this.close(CLOSE.busy, "rate-limited");
		const message = parse(data);
		if (message === undefined) {
			return this.close(CLOSE.protocol, "unknown-message");
		}
		if (message.type === "unsubscribe") return this.#drop(message.id);
		if (this.#listeners.has(message.id)) {
			return this.close(CLOSE.protocol, "id-in-use");
		}
		void this.#subscribe(message);
	}

	async #subscribe({
		id,
		topic,
		params,
	}: {
		id: number;
		topic: string;
		params: unknown;
	}): Promise<void> {
		if (this.#listeners.size >= this.deps.limits.topicsPerConnection) {
			return this.#send({ type: "refused", id, retry: false });
		}
		const listener: Listener = {
			reader: this.reader,
			changed: () => this.#send({ type: "changed", id }),
			refused: (reason) => {
				if (reason === "ended") {
					return this.close(CLOSE.policy, "session-ended");
				}
				this.#drop(id);
				this.#send({ type: "refused", id, retry: reason === "failed" });
			},
		};
		this.#listeners.set(id, listener);
		// The page may have lost interest, or be gone, by the time the plugin has answered.
		const joined = await this.deps.channels.join(
			listener,
			topic,
			params,
			() => this.#listeners.get(id) === listener,
		);
		if (joined) this.#send({ type: "ready", id });
	}

	#drop(id: number): void {
		const listener = this.#listeners.get(id);
		if (listener === undefined) return;
		this.#listeners.delete(id);
		this.deps.channels.leave(listener);
	}

	/** Part of each heartbeat: a session that ended ends the connection, and so does a page that listens to nothing. */
	async #check(): Promise<void> {
		if (this.#listeners.size === 0) return this.close(CLOSE.normal, "idle");
		try {
			if (await this.deps.stillIn(this.reader)) return;
			this.close(CLOSE.policy, "session-ended");
		} catch (err) {
			this.deps.log.error({ err }, "A live connection could not be checked");
			this.close(CLOSE.failure, "internal");
		}
	}

	/** One second of local flow control; false when the page sends too much. */
	#takeSlot(): boolean {
		const now = this.deps.clock();
		if (now - this.#windowStart >= 1000) {
			this.#windowStart = now;
			this.#windowCount = 0;
		}
		this.#windowCount += 1;
		return this.#windowCount <= this.deps.limits.messagesPerSecond;
	}

	#finish(): void {
		if (this.#ended) return;
		this.#ended = true;
		this.#stopHeartbeat();
		for (const id of [...this.#listeners.keys()]) this.#drop(id);
		this.deps.onEnded(this);
	}
}

/** The message in a frame, or `undefined` for anything else. */
function parse(data: RawData) {
	try {
		// `ws` hands a text frame over as one Buffer (its default `binaryType`).
		const parsed = v.safeParse(
			clientMessage,
			JSON.parse((data as Buffer).toString("utf8")),
		);
		return parsed.success ? parsed.output : undefined;
	} catch {
		return undefined;
	}
}

/*
 * The page's connection to the live server (`/live`, ADR 0086). All components of a page share one socket. It opens
 * with the first of them that listens, reconnects after a drop with the backoff of the editors, and says again what
 * the page listens to. The server ends a connection that nobody uses any more.
 */
import type { LiveListener, LiveSource } from "@tingbok/plugin-sdk/client";
import type { LiveParams } from "@tingbok/plugin-sdk";
import { backoffDelay } from "#lib/editor/connection/backoff.ts";

/** How long a connection attempt may take; the browser's own limit is minutes long. */
export const CONNECT_TIMEOUT_MS = 10_000;
/** The shortest wait before asking again for a topic whose plugin could not answer; up to twice as long. */
export const ASK_AGAIN_MS = 10_000;

/** The part of a WebSocket that the client uses; tests pass a fake. */
export type LiveSocket = Pick<WebSocket, "readyState" | "send" | "close"> & {
	onopen: ((event: never) => void) | null;
	onmessage: ((event: { data: string }) => void) | null;
	onclose: ((event: never) => void) | null;
};

export type LiveClientOptions = {
	/** Opens the socket; by default the browser's WebSocket to `/live` of this site. */
	open?: () => LiveSocket;
	/** A uniform random number in [0, 1), which spreads the pages that reconnect. */
	random?: () => number;
};

/** One subscription. It gets a new id when it is made again, so that a late message about the old one means nothing. */
type Entry = {
	id: number;
	topic: string;
	params: LiveParams;
	listener: LiveListener;
	/** Waits to ask again, after the plugin could not answer. */
	again?: ReturnType<typeof setTimeout>;
};

type ServerMessage = {
	type: "ready" | "changed" | "refused";
	id: number;
	retry?: boolean;
};

const OPEN = 1;

function browserSocket(): LiveSocket {
	const url = new URL("/live", location.href);
	url.protocol = url.protocol.replace("http", "ws");
	return new WebSocket(url) as unknown as LiveSocket;
}

export class LiveClient implements LiveSource {
	readonly #open: () => LiveSocket;
	readonly #random: () => number;
	/** What the page listens to, by the id of the subscription. */
	readonly #entries = new Map<number, Entry>();
	#lastId = 0;
	#socket: LiveSocket | undefined;
	/** The failed attempts since the server last answered. */
	#attempt = 0;
	#retry: ReturnType<typeof setTimeout> | undefined;

	constructor({
		open = browserSocket,
		random = Math.random,
	}: LiveClientOptions = {}) {
		this.#open = open;
		this.#random = random;
	}

	follow(topic: string, params: LiveParams, listener: LiveListener) {
		const entry: Entry = { id: 0, topic, params, listener };
		this.#add(entry);
		return () => {
			clearTimeout(entry.again);
			if (this.#entries.delete(entry.id) && this.#socket?.readyState === OPEN) {
				this.#send({ type: "unsubscribe", id: entry.id });
			}
		};
	}

	#add(entry: Entry): void {
		entry.id = ++this.#lastId;
		this.#entries.set(entry.id, entry);
		if (this.#socket?.readyState === OPEN) this.#subscribe(entry);
		// Otherwise it is sent when the socket that is opening, or the next one, opens.
		else if (this.#socket === undefined && this.#retry === undefined) {
			this.#connect();
		}
	}

	#subscribe({ id, topic, params }: Entry): void {
		this.#send({ type: "subscribe", id, topic, params });
	}

	#send(message: object): void {
		this.#socket!.send(JSON.stringify(message));
	}

	#connect(): void {
		const socket = this.#open();
		this.#socket = socket;
		// Closing a socket that has not opened yet ends the attempt like any other drop.
		const watchdog = setTimeout(() => socket.close(), CONNECT_TIMEOUT_MS);
		socket.onopen = () => {
			clearTimeout(watchdog);
			for (const entry of this.#entries.values()) this.#subscribe(entry);
		};
		socket.onmessage = ({ data }) => this.#receive(JSON.parse(data));
		socket.onclose = () => {
			clearTimeout(watchdog);
			this.#socket = undefined;
			for (const { listener } of this.#entries.values()) {
				listener.connected(false);
			}
			if (this.#entries.size > 0) this.#reconnect();
		};
	}

	#reconnect(): void {
		this.#retry = setTimeout(
			() => {
				this.#retry = undefined;
				if (this.#entries.size > 0) this.#connect();
			},
			backoffDelay(this.#attempt, this.#random()),
		);
		this.#attempt += 1;
	}

	#receive({ type, id, retry }: ServerMessage): void {
		const entry = this.#entries.get(id);
		if (entry === undefined) return;
		const { listener } = entry;
		if (type === "refused") {
			this.#entries.delete(id);
			listener.connected(false);
			if (retry) {
				entry.again = setTimeout(
					() => this.#add(entry),
					ASK_AGAIN_MS * (1 + this.#random()),
				);
			}
			return;
		}
		if (type === "ready") {
			this.#attempt = 0;
			listener.connected(true);
		}
		// Something may have changed before the server began to listen, so `ready` counts as well.
		listener.changed();
	}
}

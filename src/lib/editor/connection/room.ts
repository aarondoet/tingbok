/*
 * The connection of one protocol's room, as the editors and the status region see it (P5-10).
 *
 * The room keeps the document and the awareness while the socket comes and goes: edits made while
 * the socket is down stay in the document, and the handshake of the next connection sends them
 * (`../source/socket.ts`). This class owns the socket, reconnects after a drop with the backoff of
 * `backoff.ts`, and reports one state, which the status region and the editors read.
 *
 * Close codes (`src/lib/server/collab/wire.ts`): 1001 means the instance is draining, so the room
 * reconnects at once and another instance takes it; 1008 means the access ended, so the room stops
 * and is read-only. Any other close is a drop and is retried with backoff.
 *
 * Refusals: `read-only` makes the room read-only for the rest of the page's life, `too-large` and
 * `room-full` are kept as the reason the last change is not saved, and `rate-limited` restarts the
 * connection with backoff (the handshake sends the unsaved changes again). `agenda-locked` is kept as
 * the reason and makes the room read-only too: the change can never be saved, so this page stops
 * sending and asks for a reload, which shows the agenda as it is.
 */
import type { Awareness } from "@y/protocols/awareness";
import type * as Y from "@y/y";
import {
	connectProtocol,
	type ProtocolSocket,
	type SocketLike,
} from "../source/socket.ts";
import { SaveTracker } from "../source/saves.ts";
import { backoffDelay } from "./backoff.ts";

/** Connecting: the socket is opening or the handshake runs. Live: open. Reconnecting: waiting for a retry. Closed: access ended. */
export type RoomStatus = "connecting" | "live" | "reconnecting" | "closed";

/** Why the editors do not accept changes: the page's load data, a refusal, or the end of access. */
export type ReadOnlyReason =
	"permission" | "locked" | "refused" | "access-ended";

/** Why the last change could not be saved; the server refuses it on every retry. */
export type RefusalReason = "too-large" | "room-full" | "agenda-locked";

export type RoomState = {
	readonly status: RoomStatus;
	readonly readOnly: ReadOnlyReason | undefined;
	/** This client has changes the server has not committed yet. */
	readonly unsaved: boolean;
	/** Set while the unsaved changes are refused for this reason. */
	readonly refusal: RefusalReason | undefined;
};

/** The close code of a draining instance (reconnect elsewhere). */
export const CLOSE_DRAINING = 1001;
/** The close code of an access that ended (access revoked, or the groups no longer allow it). */
export const CLOSE_ACCESS_ENDED = 1008;

/**
 * How long a connection attempt may take to open before it is given up and retried. A dead network
 * path never answers, and the browser's own timeout is minutes long.
 */
export const CONNECT_TIMEOUT_MS = 10_000;

export type RoomOptions = {
	doc: Y.Doc;
	awareness: Awareness;
	/** The room's URL, `wss://…/collab/<protocolId>`. */
	url: string;
	/** Read-only from the page's load data: the user may only read, or the protocol is published. */
	readOnly?: "permission" | "locked";
	/** Creates the socket; the browser's WebSocket by default. */
	open?: (url: string) => SocketLike;
	/** A uniform random number in [0, 1): the jitter of the backoff. Math.random by default. */
	random?: () => number;
	/** Runs `run` after `ms` and returns the cancel function. setTimeout by default. */
	schedule?: (run: () => void, ms: number) => () => void;
	/** Told each new state (only when it changed). */
	onChange?: (state: RoomState) => void;
};

function defaultSchedule(run: () => void, ms: number): () => void {
	const id = setTimeout(run, ms);
	return () => clearTimeout(id);
}

function sameState(a: RoomState, b: RoomState): boolean {
	return (
		a.status === b.status &&
		a.readOnly === b.readOnly &&
		a.unsaved === b.unsaved &&
		a.refusal === b.refusal
	);
}

export class RoomConnection {
	readonly #options: RoomOptions;
	readonly #random: () => number;
	readonly #schedule: (run: () => void, ms: number) => () => void;
	readonly #tracker: SaveTracker;
	/** Set by the first `#connect`, in the constructor. */
	#socket!: ProtocolSocket;
	#status: RoomStatus = "connecting";
	/** The retries of the current outage; reset when a connection opens. */
	#attempt = 0;
	#pageReadOnly: "permission" | "locked" | undefined;
	#refused = false;
	#accessEnded = false;
	#refusal: RefusalReason | undefined;
	#cancelRetry: (() => void) | undefined;
	/** Counts the socket attempts; the callbacks of an attempt that was given up are ignored. */
	#generation = 0;
	#cancelWatchdog: (() => void) | undefined;
	#closed = false;
	#state: RoomState;

	constructor(options: RoomOptions) {
		this.#options = options;
		this.#random = options.random ?? Math.random;
		this.#schedule = options.schedule ?? defaultSchedule;
		this.#pageReadOnly = options.readOnly;
		this.#tracker = new SaveTracker(options.doc, () => this.#emit());
		this.#state = this.#snapshot();
		options.doc.on("update", this.#emit);
		this.#connect();
	}

	/** The current state. */
	get state(): RoomState {
		return this.#state;
	}

	/** The page's read-only state changed (the protocol was published, or the user's rights changed). */
	setReadOnly(reason: "permission" | "locked" | undefined): void {
		this.#pageReadOnly = reason;
		this.#emit();
	}

	/** Retries now instead of waiting for the backoff; does nothing unless a retry is waiting. */
	reconnectNow(): void {
		if (this.#status !== "reconnecting" || this.#closed) return;
		this.#connect();
	}

	/** Ends the room for good (the page is leaving). */
	close(): void {
		if (this.#closed) return;
		this.#closed = true;
		this.#cancelRetry?.();
		this.#cancelRetry = undefined;
		this.#cancelConnectWatch();
		this.#options.doc.off("update", this.#emit);
		this.#socket.close();
	}

	#connect(): void {
		this.#cancelRetry?.();
		this.#cancelRetry = undefined;
		this.#cancelConnectWatch();
		const generation = ++this.#generation;
		this.#status = "connecting";
		this.#socket = connectProtocol({
			doc: this.#options.doc,
			awareness: this.#options.awareness,
			url: this.#options.url,
			open: this.#options.open,
			tracker: this.#tracker,
			onStatus: (status) => {
				if (generation === this.#generation && status === "open")
					this.#opened();
			},
			onRefused: (code) => {
				if (generation === this.#generation) this.#refusedBy(code);
			},
			onClose: (code) => {
				if (generation === this.#generation) this.#closedBy(code);
			},
		});
		this.#cancelWatchdog = this.#schedule(
			() => this.#connectTimedOut(generation),
			CONNECT_TIMEOUT_MS,
		);
		this.#emit();
	}

	#opened(): void {
		this.#cancelConnectWatch();
		this.#status = "live";
		this.#attempt = 0;
		this.#emit();
	}

	#cancelConnectWatch(): void {
		this.#cancelWatchdog?.();
		this.#cancelWatchdog = undefined;
	}

	/** An attempt that did not open in time is given up: its socket is closed and a retry is scheduled. */
	#connectTimedOut(generation: number): void {
		// Every exit from an attempt cancels its watchdog, so a watchdog that runs is for the current attempt.
		if (generation !== this.#generation) return;
		this.#generation += 1;
		this.#cancelWatchdog = undefined;
		this.#socket.close();
		this.#retry();
	}

	#closedBy(code: number): void {
		this.#cancelConnectWatch();
		if (code === CLOSE_ACCESS_ENDED) {
			this.#accessEnded = true;
			this.#status = "closed";
			this.#emit();
			return;
		}
		if (code === CLOSE_DRAINING) {
			this.#connect();
			return;
		}
		this.#retry();
	}

	#retry(): void {
		this.#cancelConnectWatch();
		this.#status = "reconnecting";
		const delay = backoffDelay(this.#attempt, this.#random());
		this.#attempt += 1;
		this.#cancelRetry = this.#schedule(() => {
			this.#cancelRetry = undefined;
			this.#connect();
		}, delay);
		this.#emit();
	}

	#refusedBy(code: string): void {
		this.#cancelConnectWatch();
		if (code === "rate-limited") {
			this.#socket.close();
			this.#retry();
			return;
		}
		if (code === "read-only") {
			this.#refused = true;
		} else if (code === "too-large" || code === "room-full") {
			this.#refusal = code;
		} else if (code === "agenda-locked") {
			this.#refused = true;
			this.#refusal = code;
		} else {
			// `awareness-too-large` and codes from a newer server: nothing for the room to do.
			return;
		}
		this.#emit();
	}

	#snapshot(): RoomState {
		const unsaved = this.#tracker.unsaved;
		let readOnly: ReadOnlyReason | undefined;
		if (this.#accessEnded) readOnly = "access-ended";
		else if (this.#pageReadOnly !== undefined) readOnly = this.#pageReadOnly;
		else if (this.#refused) readOnly = "refused";
		return {
			status: this.#status,
			readOnly,
			unsaved,
			refusal: unsaved ? this.#refusal : undefined,
		};
	}

	/** Recomputes the state and tells the listener when it changed. */
	readonly #emit = (): void => {
		const next = this.#snapshot();
		if (sameState(next, this.#state)) return;
		this.#state = next;
		this.#options.onChange?.(next);
	};
}

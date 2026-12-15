/**
 * One collaboration connection (SPEC §6.6): the frames of one socket, in order, with the checks that
 * apply to each: access (read or write, refreshed per batch and per heartbeat), the local flow
 * control, the user's shared budget, the update limits and the awareness throttle.
 */
import type { RawData, WebSocket } from "ws";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import {
	messageYjsSyncStep1,
	messageYjsSyncStep2,
	messageYjsUpdate,
	readSyncStep1,
} from "@y/protocols/sync";
import { encodeAwarenessUpdate } from "@y/protocols/awareness";
import { HookAbort } from "@tingbok/plugin-sdk";
import type { Temporal } from "#lib/time/temporal.ts";
import type { Logger } from "../log.ts";
import { AgendaLocked, type CollabStore } from "./store.ts";
import { accessOf, type Access, type AccessDeps } from "./access.ts";
import type { CollabLimits } from "./limits.ts";
import type { Peer, Room, Rooms } from "./rooms.ts";
import {
	ackFrame,
	awarenessFrame,
	CLOSE,
	type ErrorCode,
	errorFrame,
	FRAME_AWARENESS,
	FRAME_SYNC,
	isEmptyUpdate,
	step1Frame,
} from "./wire.ts";

export type Granted = Extract<Access, { kind: "granted" }>;

export type ConnectionDeps = {
	rooms: Rooms;
	store: Pick<CollabStore, "append">;
	access: AccessDeps;
	/** Counts a message against the user's shared budget; false when it is used up. */
	consumeBudget(userId: string): Promise<boolean>;
	/** The clock in milliseconds (injected for tests). */
	clock(): number;
	/** How often the heartbeat runs, in milliseconds. */
	heartbeatMs: number;
	/** How old the group snapshot may be at a heartbeat (the interval minus one heartbeat). */
	heartbeatWithin: Temporal.Duration;
	limits: CollabLimits;
	log: Pick<Logger, "warn" | "error">;
	/** Called once, when the connection has ended. */
	onEnded(connection: Connection): void;
};

export class Connection implements Peer {
	readonly clientIds = new Set<number>();
	private access: Granted;
	private room!: Room;
	private started = false;
	private alive = true;
	private closed = false;
	private finished = false;
	/**
	 * The frames of the socket, one after the other. They wait until the connection has joined its
	 * room (`start`): a client may send before the room has loaded, and no frame may be lost then.
	 */
	private queue: Promise<void>;
	private joined!: () => void;
	private windowStart = Number.NEGATIVE_INFINITY;
	private windowCount = 0;
	private lastAwareness = Number.NEGATIVE_INFINITY;
	private pendingAwareness: Uint8Array | undefined;
	private flushTimer: ReturnType<typeof setTimeout> | undefined;
	private heartbeatTimer: ReturnType<typeof setTimeout> | undefined;

	constructor(
		private readonly socket: WebSocket,
		readonly userId: string,
		readonly protocolId: string,
		access: Granted,
		private readonly deps: ConnectionDeps,
	) {
		this.access = access;
		this.queue = new Promise((resolve) => {
			this.joined = resolve;
		});
		// The handlers are attached at once, so no frame and no close is missed while the room loads.
		this.socket.on("message", (data: RawData, isBinary: boolean) =>
			this.receive(data, isBinary),
		);
		this.socket.on("pong", () => {
			this.alive = true;
		});
		this.socket.on("close", () => this.finish());
		this.socket.on("error", (error: Error) =>
			this.deps.log.warn(
				{ err: error, protocolId: this.protocolId },
				"A collaboration socket failed",
			),
		);
	}

	/**
	 * Joins the room (the peer is added by `rooms.open`, which runs before the socket exists) and
	 * sends the first frames: the server's state and the presence. The frames received meanwhile are
	 * handled now. A connection that ended while it was joining leaves the room at once.
	 */
	start(room: Room): void {
		this.room = room;
		this.started = true;
		this.joined();
		if (this.finished) {
			this.deps.rooms.leave(room, this);
			return;
		}
		this.scheduleBeat();
		this.send(step1Frame(this.room.doc));
		const present = [...this.room.awareness.getStates().keys()];
		if (present.length > 0) {
			this.send(
				awarenessFrame(encodeAwarenessUpdate(this.room.awareness, present)),
			);
		}
	}

	/** Sends a frame to the client (ignored once the connection has ended). */
	send(frame: Uint8Array): void {
		if (!this.closed && this.socket.readyState === this.socket.OPEN) {
			this.socket.send(frame);
		}
	}

	/** Ends the connection with a close code and a reason. */
	close(code: number, reason: string): void {
		if (this.closed) return;
		this.closed = true;
		this.socket.close(code, reason);
		this.finish();
	}

	/** Re-checks the access now (after a change of the access lists) and closes when it is gone. */
	async recheck(): Promise<void> {
		await this.guard(async () => {
			await this.refresh();
		});
	}

	/** The server is draining: the client reconnects, possibly to another instance. */
	drain(): void {
		this.close(CLOSE.draining, "draining");
	}

	private receive(data: RawData, isBinary: boolean): void {
		if (!isBinary) {
			this.close(CLOSE.binary, "binary-frames-only");
			return;
		}
		const bytes = toBytes(data);
		// `guard` never rejects: a failure ends the connection, so the queue keeps running.
		this.queue = this.queue.then(() => this.guard(() => this.handle(bytes)));
	}

	/** Runs an operation; an unexpected failure ends the connection with an internal error. */
	private async guard(operation: () => Promise<void>): Promise<void> {
		if (this.closed) return;
		try {
			await operation();
		} catch (error) {
			this.deps.log.error(
				{ err: error, protocolId: this.protocolId },
				"A collaboration connection failed",
			);
			this.close(CLOSE.failure, "internal");
		}
	}

	private async handle(bytes: Uint8Array): Promise<void> {
		if (!this.takeSlot()) return this.refuse("rate-limited");
		if (!(await this.deps.consumeBudget(this.userId))) {
			return this.refuse("rate-limited");
		}
		if (!(await this.refresh())) return;
		const decoder = decoding.createDecoder(bytes);
		const type = decoding.readVarUint(decoder);
		if (type === FRAME_SYNC) return this.sync(decoder);
		if (type === FRAME_AWARENESS) return this.awareness(decoder);
		this.close(CLOSE.protocol, "unknown-frame");
	}

	/** Loads the access now; false (and closed) when it is gone. */
	private async refresh(within?: Temporal.Duration): Promise<boolean> {
		const access = await accessOf(
			this.deps.access,
			this.userId,
			this.protocolId,
			within,
		);
		if (access.kind === "ended") {
			this.close(CLOSE.policy, "session-ended");
			return false;
		}
		if (access.kind === "missing") {
			this.close(CLOSE.policy, "protocol-gone");
			return false;
		}
		if (!access.read) {
			this.close(CLOSE.policy, "access-revoked");
			return false;
		}
		this.access = access;
		return true;
	}

	private async sync(decoder: decoding.Decoder): Promise<void> {
		const sub = decoding.readVarUint(decoder);
		if (sub === messageYjsSyncStep1) {
			const encoder = encoding.createEncoder();
			encoding.writeVarUint(encoder, FRAME_SYNC);
			readSyncStep1(decoder, encoder, this.room.doc);
			this.send(encoding.toUint8Array(encoder));
			return;
		}
		if (sub === messageYjsSyncStep2 || sub === messageYjsUpdate) {
			const update = decoding.readVarUint8Array(decoder);
			// Answering the server's state vector, a client with nothing new sends an empty update:
			// there is nothing to store, and a reader must not be refused for it.
			if (isEmptyUpdate(update)) return;
			return this.write(update);
		}
		this.close(CLOSE.protocol, "unknown-sync-message");
	}

	/** A client's update: committed first, then applied, sent to the others and acknowledged. */
	private async write(update: Uint8Array): Promise<void> {
		const { limits } = this.deps;
		if (!this.access.write) return this.refuse("read-only");
		if (update.byteLength > limits.maxUpdateBytes)
			return this.refuse("too-large");
		if (this.room.bytes + update.byteLength > limits.maxRoomBytes) {
			return this.refuse("room-full");
		}
		let id: number;
		try {
			id = await this.deps.store.append(
				this.protocolId,
				update,
				{ kind: "user", userId: this.userId },
				// After the agenda is locked, a user without the override may not change its outline.
				this.access.overrideAgenda ? "audit" : "enforce",
			);
		} catch (error) {
			if (error instanceof HookAbort) return this.refuse("vetoed");
			if (error instanceof AgendaLocked) return this.refuse("agenda-locked");
			throw error;
		}
		this.deps.rooms.commit(this.room, update, id, this);
		this.send(ackFrame(id));
	}

	private awareness(decoder: decoding.Decoder): void {
		const update = decoding.readVarUint8Array(decoder);
		if (update.byteLength > this.deps.limits.maxAwarenessBytes) {
			return this.refuse("awareness-too-large");
		}
		const now = this.deps.clock();
		const interval = 1000 / this.deps.limits.awarenessPerSecond;
		if (
			this.pendingAwareness === undefined &&
			now - this.lastAwareness >= interval
		) {
			this.lastAwareness = now;
			this.deps.rooms.awareness(this.room, update, this);
			return;
		}
		// Too soon: only the newest state is kept and sent when the slot opens.
		this.pendingAwareness = update;
		this.flushTimer ??= setTimeout(
			() => this.flushAwareness(),
			Math.max(0, this.lastAwareness + interval - now),
		);
	}

	/** The timer exists only while an update is pending: `finish` clears both, so this always has one. */
	private flushAwareness(): void {
		this.flushTimer = undefined;
		const update = this.pendingAwareness!;
		this.pendingAwareness = undefined;
		this.lastAwareness = this.deps.clock();
		this.deps.rooms.awareness(this.room, update, this);
	}

	/** One second of local flow control; false when the connection sends too much. */
	private takeSlot(): boolean {
		const now = this.deps.clock();
		if (now - this.windowStart >= 1000) {
			this.windowStart = now;
			this.windowCount = 0;
		}
		this.windowCount += 1;
		return this.windowCount <= this.deps.limits.messagesPerSecond;
	}

	private refuse(code: ErrorCode): void {
		this.send(errorFrame(code));
	}

	/**
	 * The heartbeat: a ping, then the groups and the access (SPEC §6.6). Each beat schedules the
	 * next one, so a connection never has two; the timer belongs to this connection only (like the
	 * bus heartbeat, it guards the socket and holds no shared state).
	 */
	private async beat(): Promise<void> {
		if (!this.alive) {
			this.socket.terminate();
			return;
		}
		this.alive = false;
		this.socket.ping();
		await this.guard(async () => {
			await this.refresh(this.deps.heartbeatWithin);
		});
		this.scheduleBeat();
	}

	private scheduleBeat(): void {
		if (this.closed) return;
		this.heartbeatTimer = setTimeout(() => {
			void this.beat();
		}, this.deps.heartbeatMs);
	}

	private finish(): void {
		if (this.finished) return;
		this.finished = true;
		this.closed = true;
		if (this.heartbeatTimer !== undefined) clearTimeout(this.heartbeatTimer);
		if (this.flushTimer !== undefined) clearTimeout(this.flushTimer);
		this.pendingAwareness = undefined;
		if (this.started) this.deps.rooms.leave(this.room, this);
		this.deps.onEnded(this);
	}
}

/** The bytes of one binary frame. */
function toBytes(data: RawData): Uint8Array {
	if (Array.isArray(data)) return new Uint8Array(Buffer.concat(data));
	if (data instanceof ArrayBuffer) return new Uint8Array(data);
	return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

/**
 * The collaboration server of one instance (SPEC §6.6, ADR 0007): it admits WebSocket upgrades on
 * `/collab/<protocolId>`, runs the connections, keeps the instance's rooms and listens to the bus.
 * It holds no state that another instance could not rebuild: rooms come from the log, and every
 * decision is taken again from the database and the policy.
 *
 * Admission: a session is required (401 otherwise), the Origin must be the app's (403), the user
 * must be able to read the internal version (`core:protocol.read-internal`, implied by edit;
 * a public reader gets 403), and the protocol must exist (404).
 */
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer } from "ws";
import type { Bus } from "../bus/index.ts";
import type { Logger } from "../log.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { accessOf, type AccessDeps } from "./access.ts";
import { createCollabBus } from "./collab-bus.ts";
import { type ConnectionDeps, Connection } from "./connection.ts";
import { COLLAB_LIMITS, type CollabLimits } from "./limits.ts";
import type { CollabStore } from "./store.ts";
import { createRooms } from "./rooms.ts";
import { CLOSE } from "./wire.ts";

export type CollabServerDeps = {
	bus: Bus;
	store: Pick<CollabStore, "append" | "load" | "readSince">;
	access: AccessDeps;
	/** Counts a message against the user's shared budget; false when it is used up. */
	consumeBudget(userId: string): Promise<boolean>;
	/** The signed-in user of a request's headers, or undefined. */
	session(headers: Headers): Promise<string | undefined>;
	/** The origin the app is served from (`PUBLIC_URL`). */
	origin: string;
	/** The group refresh interval, in seconds: the heartbeat checks snapshots older than this minus one heartbeat. */
	groupsRefreshSeconds: number;
	/** The topic that announces a change of the access lists on the `cache` channel. */
	accessTopic: string;
	limits?: CollabLimits;
	/** The clock in milliseconds (default: Temporal's). */
	clock?: () => number;
	log: Pick<Logger, "info" | "warn" | "error">;
};

export type CollabServer = {
	/** Serves an upgrade request for `/collab/<protocolId>`; false when the request is not for it. */
	handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): boolean;
	/** Re-checks every open connection (after an access list changed). */
	recheckAll(): Promise<void>;
	/** Closes every connection (the instance is draining) and stops listening to the bus. */
	drain(): Promise<void>;
	/** The number of open connections on this instance. */
	count(): number;
	/**
	 * Tells this instance's open rooms of a protocol that its log has grown. The bus does not deliver an
	 * instance's own messages here, so a write made on this instance calls this after its commit.
	 */
	notifyRooms(protocolId: string): void;
};

const PROTOCOL_PATH = /^\/collab\/([^/]+)$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUS_TEXT = {
	401: "Unauthorized",
	403: "Forbidden",
	404: "Not Found",
	500: "Internal Server Error",
} as const;

export function createCollabServer(deps: CollabServerDeps): CollabServer {
	const limits = deps.limits ?? COLLAB_LIMITS;
	const clock = deps.clock ?? (() => Temporal.Now.instant().epochMilliseconds);
	const collabBus = createCollabBus(deps.bus);
	const rooms = createRooms({
		store: deps.store,
		relay: collabBus.relayAwareness,
		log: deps.log,
	});
	const connections = new Set<Connection>();
	const sockets = new WebSocketServer({
		noServer: true,
		maxPayload: limits.maxUpdateBytes + 1024,
	});
	const connectionDeps: ConnectionDeps = {
		rooms,
		store: deps.store,
		access: deps.access,
		consumeBudget: deps.consumeBudget,
		clock,
		heartbeatMs: limits.heartbeatSeconds * 1000,
		// A snapshot older than the refresh interval minus one heartbeat is refreshed at the heartbeat,
		// so a removed group is seen within one refresh interval.
		heartbeatWithin: Temporal.Duration.from({
			seconds: Math.max(0, deps.groupsRefreshSeconds - limits.heartbeatSeconds),
		}),
		limits,
		log: deps.log,
		onEnded: (connection) => connections.delete(connection),
	};

	const unsubscribes = [
		collabBus.subscribe((message) => {
			if (message.kind === "update") {
				rooms.notify(message.protocolId);
				return;
			}
			const room = rooms.find(message.protocolId);
			if (room) rooms.awareness(room, message.update, "bus");
		}),
		deps.bus.subscribe("cache", ({ payload }) => {
			if (payload === deps.accessTopic) void recheckAll();
		}),
		deps.bus.onResync(() => rooms.resyncAll()),
	];

	async function recheckAll(): Promise<void> {
		await Promise.all([...connections].map((c) => c.recheck()));
	}

	async function admit(
		req: IncomingMessage,
		socket: Duplex,
		head: Buffer,
		protocolId: string,
	): Promise<void> {
		if (!UUID.test(protocolId)) return refuse(socket, 404);
		const origin = req.headers.origin;
		if (origin !== undefined && origin !== deps.origin)
			return refuse(socket, 403);
		const userId = await deps.session(headersOf(req));
		if (userId === undefined) return refuse(socket, 401);
		const access = await accessOf(deps.access, userId, protocolId);
		if (access.kind === "ended") return refuse(socket, 401);
		if (access.kind === "missing") return refuse(socket, 404);
		if (!access.read) return refuse(socket, 403);
		sockets.handleUpgrade(req, socket, head, (ws) => {
			const connection = new Connection(
				ws,
				userId,
				protocolId,
				access,
				connectionDeps,
			);
			connections.add(connection);
			rooms.open(protocolId, connection).then(
				(room) => connection.start(room),
				(error: unknown) => {
					deps.log.error(
						{ err: error, protocolId },
						"A collaboration room could not be opened",
					);
					ws.close(CLOSE.failure, "internal");
				},
			);
		});
	}

	return {
		handleUpgrade(req, socket, head) {
			const { pathname } = new URL(req.url ?? "/", "http://collab.invalid");
			const match = PROTOCOL_PATH.exec(pathname);
			if (!match) return false;
			admit(req, socket, head, match[1]!).catch((error: unknown) => {
				deps.log.error({ err: error }, "A collaboration upgrade failed");
				refuse(socket, 500);
			});
			return true;
		},
		recheckAll,
		async drain() {
			for (const connection of [...connections]) connection.drain();
			for (const unsubscribe of unsubscribes) unsubscribe();
			rooms.close();
		},
		count: () => connections.size,
		notifyRooms: (protocolId) => rooms.notify(protocolId),
	};
}

/** Answers an upgrade request with an HTTP status and closes the socket. */
function refuse(socket: Duplex, status: keyof typeof STATUS_TEXT): void {
	socket.end(
		`HTTP/1.1 ${status} ${STATUS_TEXT[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
	);
}

/** The request's headers as a `Headers` object, for the session lookup. */
function headersOf(req: IncomingMessage): Headers {
	return new Headers(req.headers as Record<string, string>);
}

/**
 * The live server of one instance (ADR 0086): it admits WebSocket upgrades on `/live`, keeps the connections and
 * tells them what the bus brings. A signed-in user listens as that user; without a session a page listens as a
 * visitor, to public topics only.
 */
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer } from "ws";
import { Temporal } from "#lib/time/temporal.ts";
import type { CurrentGroups } from "../auth/groups.ts";
import type { Bus } from "../bus/index.ts";
import type { Logger } from "../log.ts";
import type { Actor } from "../permissions/types.ts";
import type { RateLimitRule } from "../ratelimit/index.ts";
import { CLOSE } from "../ws/close.ts";
import { headersOf, isForeign, refuse } from "../ws/handshake.ts";
import { createChannels } from "./channels.ts";
import { LiveConnection, type LiveConnectionDeps } from "./connection.ts";
import { LIVE_LIMITS, type LiveLimits } from "./limits.ts";
import { createReaders, type ReadersDeps } from "./readers.ts";

export type LiveServerDeps = {
	bus: Pick<Bus, "subscribe" | "onResync">;
	topic: ReadersDeps["topic"];
	run: ReadersDeps["run"];
	/** The signed-in user of a request's headers, or undefined. */
	session(headers: Headers): Promise<string | undefined>;
	groups: {
		current(userId: string, within?: Temporal.Duration): Promise<CurrentGroups>;
	};
	/** Counts a connection against a limit that all instances share; false when it is used up. */
	consume(rule: RateLimitRule): Promise<boolean>;
	/** The origin the app is served from (`PUBLIC_URL`). */
	origin: string;
	/** The group refresh interval, in seconds: the heartbeat refreshes snapshots older than this minus one heartbeat. */
	groupsRefreshSeconds: number;
	limits?: LiveLimits;
	/** The clock in milliseconds (default: Temporal's). */
	clock?: () => number;
	log: Pick<Logger, "warn" | "error">;
};

export type LiveServer = {
	/** Serves an upgrade request for `/live`; false when the request is not for it. */
	handleUpgrade(
		req: IncomingMessage,
		socket: Duplex,
		head: Buffer,
		address: string | undefined,
	): boolean;
	/** Closes every connection (the instance is draining) and stops listening to the bus. */
	drain(): void;
};

export function createLiveServer(deps: LiveServerDeps): LiveServer {
	const limits = deps.limits ?? LIVE_LIMITS;
	const heartbeatMs = limits.heartbeatSeconds * 1000;
	const heartbeatWithin = Temporal.Duration.from({
		milliseconds: Math.max(0, deps.groupsRefreshSeconds * 1000 - heartbeatMs),
	});
	const connections = new Set<LiveConnection>();
	const sockets = new WebSocketServer({
		noServer: true,
		maxPayload: limits.maxFrameBytes,
	});
	const readers = createReaders({
		topic: deps.topic,
		run: deps.run,
		actorOf: async (userId): Promise<Actor | undefined> => {
			const current = await deps.groups.current(userId);
			return current.kind === "ended"
				? undefined
				: { kind: "user", id: userId, groups: current.groups };
		},
		allowTimeoutMs: limits.allowTimeoutMs,
		log: deps.log,
	});
	const channels = createChannels(readers, limits);
	const connectionDeps: LiveConnectionDeps = {
		channels,
		stillIn: async (reader) =>
			reader === undefined ||
			(await deps.groups.current(reader, heartbeatWithin)).kind !== "ended",
		clock: deps.clock ?? (() => Temporal.Now.instant().epochMilliseconds),
		limits,
		log: deps.log,
		onEnded: (connection) => connections.delete(connection),
	};
	const unsubscribes = [
		// Of this instance as well: the page that made a change listens like all others.
		deps.bus.subscribe("live", ({ payload }) => void channels.changed(payload)),
		deps.bus.onResync(() => channels.allChanged()),
	];

	async function admit(
		req: IncomingMessage,
		socket: Duplex,
		head: Buffer,
		address: string | undefined,
	): Promise<void> {
		if (isForeign(req, deps.origin)) return refuse(socket, 403);
		const userId = await deps.session(headersOf(req));
		const allowed = await deps.consume(
			userId === undefined
				? {
						key: `live-connect:address:${address ?? "unknown"}`,
						...limits.connectionsPerAddress,
					}
				: { key: `live-connect:user:${userId}`, ...limits.connectionsPerUser },
		);
		if (!allowed) return refuse(socket, 429);
		sockets.handleUpgrade(req, socket, head, (ws) => {
			connections.add(new LiveConnection(ws, userId, connectionDeps));
		});
	}

	return {
		handleUpgrade(req, socket, head, address) {
			const { pathname } = new URL(req.url ?? "/", "http://live.invalid");
			if (pathname !== "/live") return false;
			admit(req, socket, head, address).catch((err: unknown) => {
				deps.log.error({ err }, "A live connection could not be opened");
				refuse(socket, 500);
			});
			return true;
		},
		drain() {
			for (const connection of [...connections]) {
				connection.close(CLOSE.draining, "draining");
			}
			for (const unsubscribe of unsubscribes) unsubscribe();
		},
	};
}

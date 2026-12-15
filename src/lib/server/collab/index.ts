/**
 * The collaboration server of this instance, started by `init()` after the bus, the jobs, the
 * authentication and the permissions (its bus subscriptions rely on the permission cache, which
 * subscribes first and so drops its entries before the collaboration server re-checks).
 */
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { auth } from "../auth/index.ts";
import type { Config } from "../config.ts";
import { bus } from "../bus/index.ts";
import { db } from "../db/index.ts";
import { jobs } from "../jobs/index.ts";
import { logger } from "../log.ts";
import { loadPolicy, TYPE_ACCESS_TOPIC } from "../permissions/index.ts";
import { rateLimit } from "../ratelimit/index.ts";
import { createCollabServer, type CollabServer } from "./server.ts";
import { COLLAB_LIMITS } from "./limits.ts";
import { recordAttribution } from "./attribution.ts";
import { auditAgendaRestructured } from "../audit/core.ts";
import { type BeforeStore, createCollabStore } from "./store.ts";
import { hookEngine } from "../../plugin-runtime/instance.ts";
import type { AppendIn } from "../protocol-access/history.ts";

export { COLLAB_LIMITS } from "./limits.ts";

/** `document.before-store` through the instance's hook engine; the handlers' patch is the text. */
export const beforeStore: BeforeStore = {
	active: () => hookEngine.has("document.before-store", "before"),
	run: async (payload) => {
		const patched = (await hookEngine.core.run(
			"document.before-store",
			payload,
		)) as typeof payload;
		return patched.text;
	},
};

let current: CollabServer | undefined;

/**
 * Appends an update in the caller's transaction, as the collaboration store does for a connection
 * (restore uses it): the attribution is recorded with it and the bus message goes out on the commit.
 */
export const appendUpdateIn: AppendIn = (
	tx,
	protocolId,
	update,
	author,
	guard,
) =>
	createCollabStore({
		database: db(),
		bus: bus(),
		jobs: jobs(),
		recordAttribution,
		recordAgendaRestructured: auditAgendaRestructured,
		beforeStore,
	}).appendIn(tx, protocolId, update, author, guard);

/** Starts the instance's collaboration server. */
export function startCollab(config: Config): void {
	const database = db();
	const messages = bus();
	const store = createCollabStore({
		database,
		bus: messages,
		jobs: jobs(),
		recordAttribution,
		recordAgendaRestructured: auditAgendaRestructured,
		beforeStore,
	});
	current = createCollabServer({
		bus: messages,
		store,
		access: {
			groups: auth().groups,
			loadProtocol: (protocolId) =>
				database.query.protocol.findFirst({
					columns: { id: true, typeId: true, status: true },
					where: { id: protocolId },
				}),
			loadPolicy,
		},
		consumeBudget: async (userId) =>
			(
				await rateLimit({
					key: `collab-budget:${userId}`,
					...COLLAB_LIMITS.userBudget,
				})
			).allowed,
		session: async (headers) =>
			(await auth().api.getSession({ headers }))?.user.id,
		origin: new URL(config.publicUrl).origin,
		groupsRefreshSeconds: config.auth.groups.refreshIntervalSeconds,
		accessTopic: TYPE_ACCESS_TOPIC,
		log: logger,
	});
}

/**
 * Brings this instance's open rooms of a protocol up to date with the log, after a write of this instance
 * has committed (see `CollabServer.notifyRooms`). Other instances hear of the write over the bus.
 */
export function notifyOpenRooms(protocolId: string): void {
	current?.notifyRooms(protocolId);
}

/** Closes the instance's collaboration connections (the drain: clients reconnect elsewhere). */
export async function stopCollab(): Promise<void> {
	const server = current;
	current = undefined;
	await server?.drain();
}

/** Serves a WebSocket upgrade for `/collab/<protocolId>`; false when it is not for the collaboration server. */
export function handleCollabUpgrade(
	req: IncomingMessage,
	socket: Duplex,
	head: Buffer,
): boolean {
	return current?.handleUpgrade(req, socket, head) ?? false;
}

/** The number of open collaboration connections of this instance (metrics and tests). */
export function collabConnections(): number {
	return current?.count() ?? 0;
}

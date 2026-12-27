/** The live server of this instance, started by `init()` after the bus, the authentication and the plugins' setup. */
import { acting } from "../../plugin-runtime/acting.ts";
import { registrations } from "../../plugin-runtime/instance.ts";
import type { UpgradeHandler } from "../../../../server/upgrade.ts";
import { auth } from "../auth/index.ts";
import { bus } from "../bus/index.ts";
import type { Config } from "../config.ts";
import { logger } from "../log.ts";
import { rateLimit } from "../ratelimit/index.ts";
import { createLiveServer, type LiveServer } from "./server.ts";

let current: LiveServer | undefined;

export function startLive(config: Config): void {
	current = createLiveServer({
		bus: bus(),
		topic: (name) => registrations.liveTopic(name),
		run: acting.run,
		session: async (headers) =>
			(await auth().api.getSession({ headers }))?.user.id,
		groups: auth().groups,
		consume: async (rule) => (await rateLimit(rule)).allowed,
		origin: new URL(config.publicUrl).origin,
		groupsRefreshSeconds: config.auth.groups.refreshIntervalSeconds,
		log: logger,
	});
}

/** Closes this instance's live connections (the drain: the pages reconnect to another one). */
export async function stopLive(): Promise<void> {
	current?.drain();
	current = undefined;
}

/** Serves a WebSocket upgrade for `/live`; false when it is for something else. */
export const handleLiveUpgrade: UpgradeHandler = (req, socket, head, address) =>
	current?.handleUpgrade(req, socket, head, address) ?? false;

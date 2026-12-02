import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

/**
 * Handles a WebSocket upgrade request; returns false when the request is not for it.
 * The app registers one in `hooks.server.ts` `init()` (docs/adr/0002-server-entry.md).
 */
export type UpgradeHandler = (
	req: IncomingMessage,
	socket: Duplex,
	head: Buffer,
) => boolean;

export const UPGRADE_HANDLER = Symbol.for("tingbok.upgrade");

type Registry = { [UPGRADE_HANDLER]?: UpgradeHandler };

export function registerUpgradeHandler(handler: UpgradeHandler): void {
	(globalThis as Registry)[UPGRADE_HANDLER] = handler;
}

export function registeredUpgradeHandler(): UpgradeHandler | undefined {
	return (globalThis as Registry)[UPGRADE_HANDLER];
}

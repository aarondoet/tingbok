/**
 * The collaboration layer on the bus (SPEC §6.4): the `collab` channel carries two kinds of payload.
 * An update is a reference, `<protocolId>:<updateId>`; the receiver reads it from the log. Awareness
 * is ephemeral and carries its data: `awareness:<protocolId>:<base64 update>`, sent with
 * `publishNow`. Nothing here is transport code: it only uses the `Bus` interface.
 */
import type { Bus, BusMessage } from "../bus/index.ts";

export const AWARENESS_PREFIX = "awareness:";

export type CollabMessage =
	| { kind: "update"; protocolId: string; updateId: number }
	| { kind: "awareness"; protocolId: string; update: Uint8Array };

export function formatAwareness(
	protocolId: string,
	update: Uint8Array,
): string {
	return `${AWARENESS_PREFIX}${protocolId}:${Buffer.from(update).toString("base64")}`;
}

/** Reads a `collab` payload; undefined for a payload that is neither kind. */
export function parseCollabMessage(payload: string): CollabMessage | undefined {
	if (payload.startsWith(AWARENESS_PREFIX)) {
		const rest = payload.slice(AWARENESS_PREFIX.length);
		const at = rest.indexOf(":");
		if (at < 0) return undefined;
		return {
			kind: "awareness",
			protocolId: rest.slice(0, at),
			update: new Uint8Array(Buffer.from(rest.slice(at + 1), "base64")),
		};
	}
	const at = payload.lastIndexOf(":");
	const digits = payload.slice(at + 1);
	if (at < 0 || !/^\d+$/.test(digits)) return undefined;
	return {
		kind: "update",
		protocolId: payload.slice(0, at),
		updateId: Number(digits),
	};
}

export type CollabBus = ReturnType<typeof createCollabBus>;

/** The collaboration layer over a bus. */
export function createCollabBus(bus: Pick<Bus, "publishNow" | "subscribe">) {
	return {
		/** Relays an awareness update to the other instances; they ignore their own. */
		relayAwareness(protocolId: string, update: Uint8Array): Promise<void> {
			return bus.publishNow("collab", formatAwareness(protocolId, update));
		},
		/** Calls `handler` for every `collab` message from the other instances. */
		subscribe(handler: (message: CollabMessage) => void): () => void {
			return bus.subscribe(
				"collab",
				(message: BusMessage) => {
					const parsed = parseCollabMessage(message.payload);
					if (parsed) handler(parsed);
				},
				{ ignoreOwn: true },
			);
		},
	};
}

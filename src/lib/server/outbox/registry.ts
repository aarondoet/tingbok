/**
 * The handlers of outbox events. Registration is static configuration (core and plugins register
 * at startup, identically on every instance); lookups happen when the dispatcher and the delivery
 * jobs run, so the order of registration and `startJobs()` does not matter.
 */
import { OUTBOX_NAME_PATTERN, type OutboxHandler } from "./types.ts";

export type HandlerRegistry = {
	/** Adds a handler; throws on a malformed or duplicate name or a malformed event name. */
	register(handler: OutboxHandler): void;
	/** The handlers that receive an event of this name. */
	forEvent(eventName: string): OutboxHandler[];
	/** The handler with this name. */
	get(handlerName: string): OutboxHandler | undefined;
};

export function createHandlerRegistry(): HandlerRegistry {
	const handlers = new Map<string, OutboxHandler>();
	return {
		register(handler) {
			if (!OUTBOX_NAME_PATTERN.test(handler.name)) {
				throw new Error(`Invalid outbox handler name "${handler.name}"`);
			}
			for (const event of handler.events) {
				if (!OUTBOX_NAME_PATTERN.test(event)) {
					throw new Error(
						`Outbox handler "${handler.name}" lists the invalid event name "${event}"`,
					);
				}
			}
			if (handlers.has(handler.name)) {
				throw new Error(
					`Outbox handler "${handler.name}" is already registered`,
				);
			}
			handlers.set(handler.name, handler);
		},
		forEvent: (eventName) =>
			[...handlers.values()].filter((handler) =>
				handler.events.includes(eventName),
			),
		get: (handlerName) => handlers.get(handlerName),
	};
}

/** The instance's handlers: register at startup, before events are dispatched. */
export const outboxHandlers: HandlerRegistry = createHandlerRegistry();

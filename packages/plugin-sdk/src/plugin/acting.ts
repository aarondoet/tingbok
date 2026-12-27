/*
 * Helpers around whoever a plugin's code acts for (`ServerContext.actor`, `asSystem`, `asUser`).
 */
import type { ServerContext } from "./context.ts";
import { AccessDenied } from "./errors.ts";

/**
 * Refuses everybody but the system: for an export whose caller alone knows who may use it, such as one that
 * sends a mail. The caller checks first, and then uses `ctx.asSystem`.
 */
export function requireSystem(
	ctx: { actor(): { kind: string } },
	what: string,
): void {
	if (ctx.actor().kind !== "system") {
		throw new AccessDenied(`${what} needs the system level (ctx.asSystem)`);
	}
}

/**
 * Runs code of a hook for the actor in its payload, which is one more restriction: a hook runs at system level.
 * The result takes a function, like `ctx.asUser`. An API key gets what a visitor gets.
 */
export function forActor(
	ctx: Pick<ServerContext, "asAnonymous" | "asUser">,
	actor: { kind: "user" | "token" | "system" | "anonymous"; id?: string },
): <T>(fn: () => Promise<T>) => Promise<T> {
	if (actor.kind === "system") return (fn) => fn();
	const { id } = actor;
	return actor.kind === "user" && id !== undefined
		? (fn) => ctx.asUser(id, fn)
		: (fn) => ctx.asAnonymous(fn);
}

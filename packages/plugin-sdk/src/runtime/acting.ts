/*
 * Who a plugin's code acts for (ADR 0081). The host sets the actor where it calls the plugin: an action, a
 * route or a page load runs as its caller, and everything else (setup, hooks, events, jobs) at system level.
 * The services of the context read the actor here, so a plugin does not pass it on, and a call into another
 * plugin's exports keeps it. Node's AsyncLocalStorage carries it through asynchronous calls: calls that run
 * at the same time each have their own.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { AccessDenied } from "../plugin/errors.ts";

/** An actor as the runtime needs it; the host's own carries the groups or the scopes as well. */
export type ActorRef = {
	kind: "user" | "token" | "system" | "anonymous";
	id?: string;
};

export interface Acting<A extends ActorRef> {
	/** The actor of the running call; the system outside of any call. */
	current(): A;
	/** Runs `fn`, and all it starts, for `actor`. */
	run<T>(actor: A, fn: () => T): T;
	/** Runs `fn`, and all it starts, at system level. */
	asSystem<T>(fn: () => T): T;
	/** `fn` for the actor of now, wherever it is called later (a callback given to other code). */
	bind<P extends unknown[], T>(fn: (...args: P) => T): (...args: P) => T;
}

/** The record of who acts. An instance of the app has one, and so has each test host. */
export function createActing<A extends ActorRef>(system: A): Acting<A> {
	const store = new AsyncLocalStorage<A>();
	const current = () => store.getStore() ?? system;
	return {
		current,
		run: (actor, fn) => store.run(actor, fn),
		asSystem: (fn) => store.run(system, fn),
		bind(fn) {
			const actor = current();
			return (...args) => store.run(actor, () => fn(...args));
		},
	};
}

/** The actors a plugin can change to, and how the host finds a user. */
export type ActingActors<A extends ActorRef> = {
	system: A;
	anonymous: A;
	/** The user with their current groups; `undefined` when the account is gone or its access has ended. */
	user(userId: string): Promise<A | undefined>;
};

/** Who a plugin's code acts for, and the part of its context that changes it. */
export interface ActingContext {
	current(): ActorRef;
	asSystem<T>(fn: () => Promise<T>): Promise<T>;
	asAnonymous<T>(fn: () => Promise<T>): Promise<T>;
	asUser<T>(userId: string, fn: () => Promise<T>): Promise<T>;
}

export function actingContext<A extends ActorRef>(
	acting: Acting<A>,
	actors: ActingActors<A>,
): ActingContext {
	return {
		current: acting.current,
		asSystem: async (fn) => acting.run(actors.system, fn),
		asAnonymous: async (fn) => acting.run(actors.anonymous, fn),
		async asUser(userId, fn) {
			const { kind, id } = acting.current();
			if (kind === "user" && id === userId) return fn();
			// Somebody's click must not borrow the rights of somebody else.
			if (kind !== "system") {
				throw new AccessDenied(
					"asUser needs the system level: call it in a job, an event or inside asSystem",
				);
			}
			// An account without access can do what every visitor can.
			const user = (await actors.user(userId)) ?? actors.anonymous;
			return acting.run(user, fn);
		},
	};
}

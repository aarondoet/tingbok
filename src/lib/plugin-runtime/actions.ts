/*
 * Calls a plugin action (`callPluginAction`, SPEC §8.9): the input is validated with the action's schema,
 * the action's permission is checked, and then the handler runs in one transaction on the plugin's own
 * connection. Unknown or inactive actions are invalid input, so a caller learns nothing about what a
 * disabled plugin registered.
 */
import type { PluginDb, PluginId } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { raise } from "../server/errors.ts";
import type { Policy } from "../server/permissions/policy.ts";
import type { Actor } from "../server/permissions/types.ts";
import type { Registrations } from "@tingbok/plugin-sdk/runtime/server";

/** Runs `fn` in one transaction on the plugin's connection. */
export type PluginTransaction = <T>(
	plugin: PluginId,
	fn: (tx: PluginDb) => Promise<T>,
) => Promise<T>;

export type CallActionOptions = {
	registrations: Registrations;
	transact: PluginTransaction;
	plugin: PluginId;
	name: string;
	input: unknown;
	actor: Actor;
	policy: Policy;
};

/** The actor as an action sees it: the kind and the id, never the groups. */
export function actionActorOf(actor: Actor): {
	kind: Actor["kind"];
	id?: string;
} {
	return actor.kind === "system" || actor.kind === "anonymous"
		? { kind: actor.kind }
		: { kind: actor.kind, id: actor.id };
}

export async function callAction({
	registrations,
	transact,
	plugin,
	name,
	input,
	actor,
	policy,
}: CallActionOptions): Promise<unknown> {
	const registered = registrations.action(plugin, name);
	if (!registered) raise("invalid-input");
	const { def } = registered;
	const checked = v.safeParse(def.input, input);
	if (!checked.success) raise("invalid-input");
	// The permission comes before the handler reads or writes anything.
	if (!policy.can(actor, def.permission)) {
		raise(actor.kind === "anonymous" ? "unauthenticated" : "forbidden");
	}
	const output = await transact(plugin, async (tx) =>
		def.handler(checked.output, { db: tx, actor: actionActorOf(actor) }),
	);
	// An output that breaks its schema is a bug in the plugin, reported as such (not as bad input).
	return def.output ? v.parse(def.output, output) : output;
}

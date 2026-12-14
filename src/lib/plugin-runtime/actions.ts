/*
 * Calls a plugin action (`callPluginAction`): the input is validated with the action's schema,
 * the action's permission is checked (against the protocol the input names, for a protocol action), and
 * then the handler runs in one transaction on the plugin's own connection. Unknown or inactive actions are invalid input, so a caller learns nothing about what a
 * disabled plugin registered.
 */
import type { PluginDb, PluginId } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { raise } from "../server/errors.ts";
import type { Policy } from "../server/permissions/policy.ts";
import type { Actor, ProtocolRef } from "../server/permissions/types.ts";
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
	/** The protocol a protocol action names in its input; `undefined` when there is none. */
	protocolRef(protocolId: string): Promise<ProtocolRef | undefined>;
};

/** The protocol an input names, or `undefined` when it names none the caller may be checked against. */
async function protocolOf(
	input: unknown,
	field: string,
	protocolRef: CallActionOptions["protocolRef"],
): Promise<ProtocolRef | undefined> {
	const id = (input as Record<string, unknown>)[field];
	return typeof id === "string" ? protocolRef(id) : undefined;
}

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
	protocolRef,
}: CallActionOptions): Promise<unknown> {
	const registered = registrations.action(plugin, name);
	if (!registered) raise("invalid-input");
	const { def } = registered;
	const checked = v.safeParse(def.input, input);
	if (!checked.success) raise("invalid-input");
	// The permission comes before the handler reads or writes anything. A protocol action is checked
	// against the protocol it names; a protocol that does not exist is refused like one not allowed, so
	// the caller learns nothing about which protocols exist.
	const resource =
		def.protocol === undefined
			? undefined
			: await protocolOf(checked.output, def.protocol, protocolRef);
	const refused = def.protocol !== undefined && resource === undefined;
	if (refused || !policy.can(actor, def.permission, resource)) {
		raise(actor.kind === "anonymous" ? "unauthenticated" : "forbidden");
	}
	const output = await transact(plugin, async (tx) =>
		def.handler(checked.output, { db: tx, actor: actionActorOf(actor) }),
	);
	// An output that breaks its schema is a bug in the plugin, reported as such (not as bad input).
	return def.output ? v.parse(def.output, output) : output;
}

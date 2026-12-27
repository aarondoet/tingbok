/*
 * Calls a plugin action (`callPluginAction`): the input is validated with the action's schema, the
 * action's permission is checked, and then the handler runs in one transaction on the plugin's own
 * connection. A resource-scoped action names the protocol or the meeting type its permission is checked
 * against. Unknown or inactive actions are invalid input, so a caller learns nothing about what a
 * disabled plugin registered.
 */
import {
	AccessDenied,
	ActionAbort,
	type PluginDb,
	type PluginId,
} from "@tingbok/plugin-sdk";
import { error } from "@sveltejs/kit";
import * as v from "valibot";
import { ERROR_STATUS, type ErrorCode } from "../errors.ts";
import { raise } from "../server/errors.ts";
import type { Policy } from "../server/permissions/policy.ts";
import type {
	Actor,
	ProtocolRef,
	Resource,
	TypeRef,
} from "../server/permissions/types.ts";
import type { Registrations } from "@tingbok/plugin-sdk/runtime/server";
import { acting } from "./acting.ts";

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
	/** The protocol a protocol action names; `undefined` when it does not exist. */
	protocolRef(protocolId: string): Promise<ProtocolRef | undefined>;
	/** The meeting type a meeting-type action names; `undefined` when it does not exist. */
	meetingTypeRef(typeId: string): Promise<TypeRef | undefined>;
	/** The address the call came from, passed on to the handler (`ActionContext.clientAddress`). */
	clientAddress?: string;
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

/** The refusal for a caller who may not run the action: anonymous callers are asked to sign in. */
function refusalOf(actor: Actor): ErrorCode {
	return actor.kind === "anonymous" ? "unauthenticated" : "forbidden";
}

/** The field of the input that names the resource, and how that resource is loaded. */
function scopeOf(
	def: { protocol?: string; meetingType?: string },
	options: Pick<CallActionOptions, "protocolRef" | "meetingTypeRef">,
):
	| { field: string; load(id: string): Promise<Resource | undefined> }
	| undefined {
	if (def.protocol !== undefined) {
		return { field: def.protocol, load: options.protocolRef };
	}
	if (def.meetingType !== undefined) {
		return { field: def.meetingType, load: options.meetingTypeRef };
	}
	return undefined;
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
	meetingTypeRef,
	clientAddress,
}: CallActionOptions): Promise<unknown> {
	const registered = registrations.action(plugin, name);
	if (!registered) raise("invalid-input");
	const { def } = registered;
	const checked = v.safeParse(def.input, input);
	if (!checked.success) raise("invalid-input");
	// The permission comes before the handler reads or writes anything. A scope that names nothing the
	// caller can be checked against (the input holds no id, or the protocol or type does not exist) is
	// refused exactly as a denial, so the caller learns nothing about which of them exist.
	const scope = scopeOf(def, { protocolRef, meetingTypeRef });
	let resource: Resource | undefined;
	if (scope !== undefined) {
		const id = (checked.output as Record<string, unknown>)[scope.field];
		resource = typeof id === "string" ? await scope.load(id) : undefined;
		if (resource === undefined) raise(refusalOf(actor));
	}
	if (!policy.can(actor, def.permission, resource)) raise(refusalOf(actor));
	let output: unknown;
	try {
		output = await acting.run(actor, () =>
			transact(plugin, async (tx) =>
				def.handler(checked.output, {
					db: tx,
					actor: actionActorOf(actor),
					clientAddress,
				}),
			),
		);
	} catch (caught) {
		if (caught instanceof AccessDenied) raise(refusalOf(actor));
		// A handler that refuses with a reason (`ActionAbort`) answers the call with that reason, in the
		// request's language. Any other failure stays generic (the server logs it).
		if (!(caught instanceof ActionAbort)) throw caught;
		error(ERROR_STATUS["action-refused"], {
			code: "action-refused",
			message: caught.reason(),
		});
	}
	// An output that breaks its schema is a bug in the plugin, reported as such (not as bad input).
	return def.output ? v.parse(def.output, output) : output;
}

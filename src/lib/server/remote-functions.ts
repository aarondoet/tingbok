/*
 * The remote-function wrappers: `remoteQuery`, `remoteCommand` and `remoteForm` wrap SvelteKit's
 * `query`, `command` and `form`. Each validates its input with its Valibot schema (SvelteKit
 * does, before the handler runs), checks its permission with `requirePermission()` (a typed
 * `unauthenticated` or `forbidden` error otherwise) unless it states why it needs none
 * (`noPermission`), opens one transaction when it writes, and hands the handler the actor, the
 * policy, the request and the transaction.
 *
 * Each wrapper remembers its definition, so tests run it without SvelteKit
 * (`tests/helpers/remote-functions.ts`).
 */
import type { RequestEvent } from "@sveltejs/kit";
import {
	command,
	form,
	getRequestEvent,
	query,
	type RemoteCommand,
	type RemoteForm,
	type RemoteFormInput,
	type RemoteFormInvalidField,
	type RemoteQueryFunction,
} from "$app/server";
import type * as v from "valibot";
import { type Database, transaction, type Transaction } from "./db/index.ts";
import type { Policy } from "./permissions/policy.ts";
import {
	actorOf,
	requestPolicy,
	requirePermission,
} from "./permissions/request.ts";
import type { Actor, PermissionId, Resource } from "./permissions/types.ts";

type MaybePromise<T> = T | Promise<T>;

/** What a handler gets besides its input. */
export type ReadContext = {
	actor: Actor;
	policy: Policy;
	event: RequestEvent;
};

/** What a writing handler gets: also the transaction it runs in. */
export type WriteContext = ReadContext & { tx: Transaction };

type ContextFor<Write extends boolean> = Write extends true
	? WriteContext
	: ReadContext;

/**
 * Who may call a remote function: everyone holding `permission` (checked before the handler reads
 * or writes anything), or everyone, with the reason it needs no permission check in
 * `noPermission`.
 */
export type Access<Input> =
	| {
			permission: PermissionId;
			/** The resource a type-scoped permission is checked on, from the validated input. */
			resource?: (input: Input, event: RequestEvent) => MaybePromise<Resource>;
			noPermission?: never;
	  }
	| {
			/** Why anyone may call it without a permission check (not empty). */
			noPermission: string;
			permission?: never;
			resource?: never;
	  };

/** Access for a command or form, which says whether it writes (one transaction around it). */
export type WriteAccess<Input, Write extends boolean> = Access<Input> & {
	write: Write;
};

export type RemoteKind = "query" | "command" | "form";

/** A remote function's parts, as the wrappers and the test helper run them. */
export type RemoteDefinition = {
	kind: RemoteKind;
	schema: v.GenericSchema | undefined;
	/** The permission checked, or none when `noPermission` says why. */
	permission: PermissionId | undefined;
	noPermission: string | undefined;
	resource:
		| ((input: unknown, event: RequestEvent) => MaybePromise<Resource>)
		| undefined;
	write: boolean;
	handler: (input: unknown, context: never, issue?: unknown) => unknown;
};

const definitions = new WeakMap<object, RemoteDefinition>();

/** The access part of a definition; a missing reason for skipping the check is refused. */
function accessOf(
	access: Access<never>,
): Pick<RemoteDefinition, "permission" | "noPermission" | "resource"> {
	if (access.noPermission !== undefined && !access.noPermission.trim()) {
		throw new Error(
			"A remote function without a permission check must say why (noPermission)",
		);
	}
	return {
		permission: access.permission,
		noPermission: access.noPermission,
		resource: access.resource as RemoteDefinition["resource"],
	};
}

/** The definition behind a remote function made with these wrappers. */
export function definitionOf(remote: object): RemoteDefinition | undefined {
	return definitions.get(remote);
}

/**
 * Runs a definition for validated input: resolves the resource, checks the permission, then calls
 * the handler, inside one transaction when it writes. `database` replaces the pool (tests).
 */
export async function execute(
	definition: RemoteDefinition,
	input: unknown,
	event: RequestEvent,
	{ issue, database }: { issue?: unknown; database?: Database } = {},
): Promise<unknown> {
	const { actor, policy } = definition.permission
		? await requirePermission(
				definition.permission,
				await definition.resource?.(input, event),
				event.locals,
			)
		: {
				actor: actorOf(event.locals),
				policy: await requestPolicy(event.locals),
			};
	const context: ReadContext = { actor, policy, event };
	const handler = definition.handler as (
		input: unknown,
		context: ReadContext | WriteContext,
		issue?: unknown,
	) => unknown;
	if (!definition.write) return handler(input, context, issue);
	return transaction(
		async (tx) => handler(input, { ...context, tx }, issue),
		database,
	);
}

function define<Remote extends object>(
	definition: RemoteDefinition,
	make: (run: (input: unknown, issue?: unknown) => Promise<unknown>) => Remote,
): Remote {
	const remote = make((input, issue) =>
		execute(definition, input, getRequestEvent(), { issue }),
	);
	definitions.set(remote, definition);
	return remote;
}

/** A remote `query` (reads only): validated input, a permission check, then the handler. */
export function remoteQuery<Schema extends v.GenericSchema, Output>(
	schema: Schema,
	access: Access<v.InferOutput<Schema>>,
	handler: (
		input: v.InferOutput<Schema>,
		context: ReadContext,
	) => MaybePromise<Output>,
): RemoteQueryFunction<v.InferInput<Schema>, Output, v.InferOutput<Schema>>;
/** A remote `query` without input. */
export function remoteQuery<Output>(
	access: Access<void>,
	handler: (input: void, context: ReadContext) => MaybePromise<Output>,
): RemoteQueryFunction<void, Output>;
export function remoteQuery(...args: unknown[]): unknown {
	const [schema, access, handler] = (
		args.length === 3 ? args : [undefined, ...args]
	) as [
		v.GenericSchema | undefined,
		Access<unknown>,
		RemoteDefinition["handler"],
	];
	return define(
		{
			kind: "query",
			schema,
			...accessOf(access as Access<never>),
			write: false,
			handler,
		},
		(run) =>
			schema
				? query(schema, (input) => run(input))
				: query(() => run(undefined)),
	);
}

/** A remote `command`: validated input, a permission check, then the handler. */
export function remoteCommand<
	Schema extends v.GenericSchema,
	Output,
	const Write extends boolean,
>(
	schema: Schema,
	access: WriteAccess<v.InferOutput<Schema>, Write>,
	handler: (
		input: v.InferOutput<Schema>,
		context: ContextFor<Write>,
	) => MaybePromise<Output>,
): RemoteCommand<v.InferInput<Schema>, Output>;
/** A remote `command` without input. */
export function remoteCommand<Output, const Write extends boolean>(
	access: WriteAccess<void, Write>,
	handler: (input: void, context: ContextFor<Write>) => MaybePromise<Output>,
): RemoteCommand<void, Output>;
export function remoteCommand(...args: unknown[]): unknown {
	const [schema, access, handler] = (
		args.length === 3 ? args : [undefined, ...args]
	) as [
		v.GenericSchema | undefined,
		WriteAccess<unknown, boolean>,
		RemoteDefinition["handler"],
	];
	return define(
		{
			kind: "command",
			schema,
			...accessOf(access as Access<never>),
			write: access.write,
			handler,
		},
		(run) =>
			schema
				? command(schema, (input) => run(input))
				: command(() => run(undefined)),
	);
}

/**
 * A remote `form` (works as a plain form post without JavaScript): the schema is shared with the
 * client for `preflight`, revalidated on the server, then the permission is checked and the
 * handler runs. Field problems found by the handler go through `issue` and `invalid()`.
 */
export function remoteForm<
	Schema extends v.GenericSchema<RemoteFormInput, Record<string, unknown>>,
	Output,
	const Write extends boolean,
>(
	schema: Schema,
	access: WriteAccess<v.InferOutput<Schema>, Write>,
	handler: (
		input: v.InferOutput<Schema>,
		context: ContextFor<Write>,
		issue: RemoteFormInvalidField<v.InferInput<Schema>>,
	) => MaybePromise<Output>,
): RemoteForm<v.InferInput<Schema>, Output> {
	return define(
		{
			kind: "form",
			schema,
			...accessOf(access as Access<never>),
			write: access.write,
			handler: handler as RemoteDefinition["handler"],
		},
		(run) =>
			form(schema as never, (input: unknown, issue: unknown) =>
				run(input, issue),
			) as unknown as RemoteForm<v.InferInput<Schema>, Output>,
	);
}

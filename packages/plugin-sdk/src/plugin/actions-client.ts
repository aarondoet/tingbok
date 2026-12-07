/*
 * The typed client of a plugin's actions. The host generates the augmentation of `PluginActions` from
 * each plugin's server entry (`ActionsOfEntry` of its `actions`), so `pluginActions("builtin:todos")` is
 * typed by the declarations. A call goes through the host's `callPluginAction`, which validates the input
 * and checks the action's permission on the server.
 */
import type { GenericSchema, InferInput, InferOutput } from "valibot";
import type { ActionDeclarations, ActionSchemas } from "./context.ts";

/**
 * The declared actions of each plugin, by plugin id. Augmented by the generated declarations
 * (`plugin-actions` in the host) as `ActionsOfEntry<typeof serverEntry>`.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- augmented by the generated declarations
export interface PluginActions {}

/** The actions a server entry declares; none when it declares no actions (or has no server entry). */
export type ActionsOfEntry<T> = T extends {
	actions: infer A extends ActionDeclarations;
}
	? A
	: Record<never, never>;

/** The typed client of a plugin's actions: each declared action is a function from its input to its output. */
export type ActionsClient<A> = {
	readonly [N in keyof A & string]: A[N] extends ActionSchemas
		? (
				input: InferInput<A[N]["input"]>,
			) => Promise<
				A[N] extends { output: infer O extends GenericSchema }
					? InferOutput<O>
					: unknown
			>
		: never;
};

/**
 * Creates the client of a plugin's actions. `call` runs one action on the host (the host's
 * `callPluginAction`); the client knows nothing else about the transport.
 */
export function createActionsClient<Id extends keyof PluginActions & string>(
	plugin: Id,
	call: (plugin: Id, name: string, input: unknown) => Promise<unknown>,
): ActionsClient<PluginActions[Id]> {
	return new Proxy(
		{},
		{
			get: (_target, name) =>
				typeof name === "string" && name !== "then"
					? (input: unknown) => call(plugin, name, input)
					: undefined,
		},
	) as ActionsClient<PluginActions[Id]>;
}

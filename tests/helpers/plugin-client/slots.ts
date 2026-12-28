/*
 * A client runtime whose plugin adds the given components to slots or replaces host components with them, for
 * the tests of what renders a slot or a replaceable component.
 */
import type { Component } from "svelte";
import type { EditorExtensionContext } from "@tingbok/plugin-sdk/editor";
import type {
	ReplaceableComponent,
	SlotName,
	UiExtensions,
} from "@tingbok/plugin-sdk";
import { ClientRuntime } from "#lib/plugin-runtime/client/runtime.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- any props
type Any = Component<any>;
type Register = (name: string, component: unknown) => void;
type Ui = {
	slot: Register;
	override: Register;
	editor: UiExtensions["editor"];
};

function runtimeOf(register: (ui: Ui) => void): ClientRuntime {
	const id = "acme:slots";
	return new ClientRuntime(
		[
			{
				id,
				version: "1.0.0",
				manifest: { id, version: "1.0.0" },
				entry: {
					kind: "client",
					setup: (ctx: { ui: Ui }) => register(ctx.ui),
				},
			},
		] as never,
		// An action answers with what it was called with.
		async (...call) => call,
	);
}

/** One plugin that adds each component to the slot it is listed under. */
export const runtimeWithSlots = (
	slots: Partial<Record<SlotName, Any>>,
): ClientRuntime =>
	runtimeOf((ui) => {
		for (const [name, component] of Object.entries(slots)) {
			ui.slot(name, component);
		}
	});

/** One plugin that replaces each host component it is listed under. */
export const runtimeWithOverrides = (
	overrides: Partial<Record<ReplaceableComponent, Any>>,
): ClientRuntime =>
	runtimeOf((ui) => {
		for (const [key, component] of Object.entries(overrides)) {
			ui.override(key, component);
		}
	});

/** One plugin that adds to the editors what `register` says. */
export const runtimeWithEditor = (
	register: (editor: UiExtensions["editor"]) => void,
): ClientRuntime => runtimeOf((ui) => register(ui.editor));

/** Calls an action of a plugin as an extension of an editor does, and answers what arrived. */
export const callOf = (context: EditorExtensionContext): Promise<unknown> => {
	const actions = context.actions as unknown as (id: string) => {
		list(input: object): Promise<unknown>;
	};
	return actions("acme:notes").list({ of: context.protocolId });
};

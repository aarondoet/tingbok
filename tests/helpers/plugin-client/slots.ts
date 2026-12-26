/* A client runtime whose plugins add the given components to slots, for the tests of what renders a slot. */
import type { Component } from "svelte";
import type { SlotName } from "@tingbok/plugin-sdk";
import { ClientRuntime } from "#lib/plugin-runtime/client/runtime.ts";

/** One plugin, `acme:slots`, that adds each component to the slot it is listed under. */
export function runtimeWithSlots(
	slots: Partial<Record<SlotName, Component<any>>>, // eslint-disable-line @typescript-eslint/no-explicit-any -- any props
): ClientRuntime {
	const id = "acme:slots";
	return new ClientRuntime(
		[
			{
				id,
				version: "1.0.0",
				manifest: { id, version: "1.0.0" },
				entry: {
					kind: "client",
					setup: ({
						ui,
					}: {
						ui: { slot: (name: string, component: unknown) => void };
					}) => {
						for (const [name, component] of Object.entries(slots)) {
							ui.slot(name, component);
						}
					},
				},
			},
		] as never,
		undefined,
	);
}

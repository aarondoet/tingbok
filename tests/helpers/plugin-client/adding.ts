import { defineClient } from "@tingbok/plugin-sdk";
import PropsProbe from "./PropsProbe.svelte";

/** A plugin for a client runtime that shows, as JSON, the props that a slot of another plugin gives it. */
export function adding(slot: string): unknown {
	const id = "acme:adds";
	return {
		id,
		version: "1.0.0",
		manifest: { id, version: "1.0.0" },
		entry: defineClient(({ ui }) => ui.slot(slot as never, PropsProbe)),
	};
}

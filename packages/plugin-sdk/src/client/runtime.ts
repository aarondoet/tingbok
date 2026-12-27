/*
 * The contract between the host's client runtime and the browser helpers of this subpath. The host
 * puts one `ClientAccess` into the Svelte context under `RUNTIME_CONTEXT`, and the plugin whose
 * component is rendering under `SCOPE_CONTEXT` (absent for host components). The keys are
 * registered with `Symbol.for`, so every copy of the SDK in one bundle finds the same keys.
 */
import type { Component } from "svelte";
import type { SlotCondition } from "../plugin/context.ts";
import type { PluginAccess, PluginClientExports } from "../plugin/exports.ts";
import type { PluginId } from "../plugin/id.ts";
import type { LiveParams } from "../plugin/live.ts";

export const RUNTIME_CONTEXT = Symbol.for("tingbok.plugin-sdk.client-runtime");
export const SCOPE_CONTEXT = Symbol.for("tingbok.plugin-sdk.plugin-scope");

// Slot content and replaceable components take the props they are given, so their props are untyped here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- any props
export type AnyComponent = Component<any>;

/** A component that a plugin added to a slot. */
export interface SlotEntry {
	plugin: PluginId;
	order: number;
	component: AnyComponent;
	when?: SlotCondition;
}

/** One replacement of a replaceable component; the last one of the plugin order wins. */
export interface OverrideLayer {
	plugin: PluginId;
	component: AnyComponent;
}

/** What a component is told about a topic it listens to. */
export interface LiveListener {
	/** Something changed, or may have changed before the page listened. */
	changed(): void;
	/** Whether changes arrive from now on. */
	connected(connected: boolean): void;
}

/** The page's connection for live updates. */
export interface LiveSource {
	/** Listens to a topic by its full name; returns what stops it. */
	follow(topic: string, params: LiveParams, listener: LiveListener): () => void;
}

/**
 * Version-aware access to the client exports of the enabled plugins, for a component of `consumer`
 * (the plugin whose component asks; `undefined` for a host component). The declared range of the
 * consumer is the default range.
 */
export interface ClientAccess {
	access(consumer: PluginId | undefined): PluginAccess<PluginClientExports>;
	/** The components added to a slot of the app or of a plugin, in their order. */
	slots(name: string): readonly SlotEntry[];
	/** The overrides of a replaceable component, in plugin order: the last one is the outermost. */
	overrides(key: string): readonly OverrideLayer[];
	/** Runs an action of a plugin on the server (the host's `callPluginAction`); absent outside a host. */
	callAction?(plugin: PluginId, name: string, input: unknown): Promise<unknown>;
	/** The live updates of the page (`useLive`); absent outside a host. */
	live?: LiveSource;
}

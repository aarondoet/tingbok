/*
 * Renders one component of a plugin's client entry in a browser test. The plugin's actions answer from `answers`:
 * a call to an action without an answer is a test failure, so every action a component calls is named by the test.
 */
import type { Component } from "svelte";
import { vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { ClientRuntime } from "#lib/plugin-runtime/client/runtime.ts";
import { englishMessages } from "../plugin-samples.ts";
import Provide from "./Provide.svelte";

/** The answer of an action to its input (a value, or a promise of one; a thrown error is a refusal). */
export type Answers = Record<string, (input: unknown) => unknown>;

/** The English text of a plugin's messages (`messages/en.json`), as the generated module would serve them. */
export function englishSamples(messages: Record<string, unknown>) {
	const texts = Object.fromEntries(
		Object.entries(messages).map(([key, value]) => [
			key,
			typeof value === "string"
				? value
				: (value as { message: string }).message,
		]),
	);
	return englishMessages(texts);
}

/** Renders `target` with the plugin's client `entry` in scope; returns the screen and the action calls. */
export async function mountPluginComponent(options: {
	pluginId: string;
	entry: unknown;
	target: Component<any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- any props
	props?: Record<string, unknown>;
	answers: Answers;
	/** Other enabled plugins (their entries), so a consumer can reach their exports. Default: none. */
	enabled?: { pluginId: string; entry: unknown }[];
}) {
	const call = vi.fn(async (_plugin: string, action: string, input: unknown) =>
		options.answers[action]?.(input),
	);
	const plugins = [
		{ pluginId: options.pluginId, entry: options.entry },
		...(options.enabled ?? []),
	];
	const runtime = new ClientRuntime(
		plugins.map(({ pluginId, entry }) => ({
			id: pluginId,
			version: "0.1.0",
			manifest: { id: pluginId, version: "0.1.0" } as never,
			entry: entry as never,
		})) as never,
		call as never,
	);
	const screen = await render(Provide, {
		props: {
			runtime,
			scope: options.pluginId as never,
			target: options.target as never,
			props: options.props ?? {},
		},
	});
	return { screen, call };
}

/** Lets the first actions of a mounted component finish (its lists load after mounting). */
export async function settle(): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 30));
}

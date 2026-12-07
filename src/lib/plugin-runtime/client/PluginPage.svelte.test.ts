import { defineClient, type PluginManifest } from "@tingbok/plugin-sdk";
import { expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import Provide from "../../../../tests/helpers/plugin-client/Provide.svelte";
import Text from "../../../../tests/helpers/plugin-client/Text.svelte";
import PluginPage from "./PluginPage.svelte";
import { ClientRuntime } from "./runtime.ts";

const runtime = () =>
	new ClientRuntime([
		{
			id: "builtin:todos",
			version: "1.0.0",
			manifest: {
				id: "builtin:todos",
				version: "1.0.0",
			} as unknown as PluginManifest,
			entry: defineClient((ctx) => {
				ctx.ui.route("/tasks/:id", Text);
			}),
		},
	]);

it("renders the page the segments match, with the plugin's parameters", async () => {
	const screen = await render(Provide, {
		props: {
			runtime: runtime(),
			target: PluginPage,
			props: { segments: ["builtin", "todos", "tasks", "4"] },
		},
	});
	expect(screen.container.querySelector("[data-text]")).not.toBeNull();
});

it("renders nothing when no page matches", async () => {
	const screen = await render(Provide, {
		props: {
			runtime: runtime(),
			target: PluginPage,
			props: { segments: ["builtin", "todos", "missing"] },
		},
	});
	expect(screen.container.querySelector("[data-text]")).toBeNull();
});

it("renders nothing without a client runtime", async () => {
	const screen = await render(PluginPage, {
		props: { segments: ["builtin", "todos", "tasks", "4"] },
	});
	expect(screen.container.querySelector("[data-text]")).toBeNull();
});

import PageData from "../../../../../../../tests/helpers/plugin-client/PageData.svelte";
import { defineClient, type PluginManifest } from "@tingbok/plugin-sdk";
import { expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import Provide from "../../../../../../../tests/helpers/plugin-client/Provide.svelte";
import Text from "../../../../../../../tests/helpers/plugin-client/Text.svelte";
import { ClientRuntime } from "#lib/plugin-runtime/client/runtime.ts";
import Page from "./+page.svelte";

it("renders the public plugin page of the segments", async () => {
	const runtime = new ClientRuntime([
		{
			id: "builtin:todos",
			version: "1.0.0",
			manifest: {
				id: "builtin:todos",
				version: "1.0.0",
			} as unknown as PluginManifest,
			entry: defineClient((ctx) => {
				ctx.ui.route("/hello", Text, { public: true });
			}),
		},
	]);
	const screen = await render(Provide, {
		props: {
			runtime,
			target: Page,
			props: { data: { segments: ["builtin", "todos", "hello"] } },
		},
	});
	expect(screen.container.querySelector("[data-text]")).not.toBeNull();
});

it("passes the page's data from the server to the page", async () => {
	const runtime = new ClientRuntime([
		{
			id: "builtin:todos",
			version: "1.0.0",
			manifest: {
				id: "builtin:todos",
				version: "1.0.0",
			} as unknown as PluginManifest,
			entry: defineClient((ctx) => {
				ctx.ui.route("/data", PageData);
			}),
		},
	]);
	const screen = await render(Provide, {
		props: {
			runtime,
			target: Page,
			props: {
				data: {
					segments: ["builtin", "todos", "data"],
					pageData: { total: 3 },
				},
			},
		},
	});
	expect(screen.container.querySelector("[data-page-data]")?.textContent).toBe(
		'{"total":3}',
	);
});

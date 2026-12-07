import { defineClient, type PluginManifest } from "@tingbok/plugin-sdk";
import { createRawSnippet } from "svelte";
import { expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import Provide from "../../../tests/helpers/plugin-client/Provide.svelte";
import Text from "../../../tests/helpers/plugin-client/Text.svelte";
import { ClientRuntime } from "#lib/plugin-runtime/client/runtime.ts";
import Layout from "./+layout.svelte";

const state = vi.hoisted(() => ({
	page: {
		data: {} as { title?: () => string; user?: { name: string } | null },
		url: new URL("http://localhost/p/x/builtin/todos/hello"),
	},
}));
vi.mock("$app/state", () => state);

useLocale("en");

const children = createRawSnippet(() => ({ render: () => "<h1>Hello</h1>" }));

it("offers sign-in to a visitor, returning to the page", async () => {
	state.page.data = { user: null };
	const screen = await render(Layout, { children } as never);
	await expect
		.element(screen.getByRole("link", { name: "Sign in" }))
		.toHaveAttribute(
			"href",
			"/login?redirect=%2Fp%2Fx%2Fbuiltin%2Ftodos%2Fhello",
		);
	await expect.element(screen.getByRole("main")).toHaveTextContent("Hello");
	await expect
		.element(screen.getByRole("link", { name: "Skip to main content" }))
		.toHaveAttribute("href", "#main");
});

it("hides the sign-in link from a signed-in user and titles the document", async () => {
	state.page.data = { user: { name: "Ida" }, title: () => "Hello" };
	const screen = await render(Layout, { children } as never);
	await expect.element(screen.getByRole("main")).toHaveTextContent("Hello");
	expect(screen.container.querySelector("a[href^='/login']")).toBeNull();
	expect(document.title).toBe("Hello · Tingbok");
});

it("shows the public header slot of plugins", async () => {
	state.page.data = { user: null };
	const runtime = new ClientRuntime([
		{
			id: "builtin:todos",
			version: "1.0.0",
			manifest: {
				id: "builtin:todos",
				version: "1.0.0",
			} as unknown as PluginManifest,
			entry: defineClient((ctx) => {
				ctx.ui.slot("public.header", Text, { order: 0 });
			}),
		},
	]);
	const screen = await render(Provide, {
		props: { runtime, target: Layout, props: { children } },
	});
	expect(screen.container.querySelector("[data-text]")).not.toBeNull();
});

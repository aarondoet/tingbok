import { defineClient, type PluginManifest } from "@tingbok/plugin-sdk";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import PropsProbe from "../../../../../tests/helpers/plugin-client/PropsProbe.svelte";
import Provide from "../../../../../tests/helpers/plugin-client/Provide.svelte";
import { runtimeWithSlots } from "../../../../../tests/helpers/plugin-client/slots.ts";
import { ClientRuntime } from "#lib/plugin-runtime/client/runtime.ts";
import Page from "./+page.svelte";

useLocale("en");

const base = {
	slug: "b-2026-12-24",
	type: "b",
	typeName: "Board",
	date: "2026-12-24",
	badges: [],
};

describe("the public protocol page", () => {
	it("shows the title, the PDF link and the text", async () => {
		const screen = await render(Page, {
			data: {
				...base,
				outline: [{ kind: "heading", level: 2, title: "Welcome" }],
			},
		} as never);
		await expect
			.element(screen.getByRole("heading", { level: 1 }))
			.toHaveTextContent("Board, 2026-12-24");
		await expect
			.element(screen.getByRole("link", { name: /PDF/ }))
			.toHaveAttribute("href", "/p/b/b-2026-12-24/export.pdf");
		await expect.element(screen.getByText("Welcome")).toBeVisible();
		await expectNoAxeViolationsInBothThemes();
	});

	it("shows the downloads of plugins, which offer nothing internal here", async () => {
		const screen = await render(Provide, {
			props: {
				runtime: runtimeWithSlots({ "protocol.downloads": PropsProbe }),
				target: Page as never,
				props: { data: { ...base, id: "p-1", typeId: "t-1", outline: [] } },
			},
		});
		expect(
			JSON.parse(screen.container.querySelector("[data-props]")!.textContent!),
		).toEqual({
			protocolId: "p-1",
			typeId: "t-1",
			slug: "b-2026-12-24",
			status: "published",
			canReadInternal: false,
		});
	});

	it("shows a plugin's block with its view, or in the plain form when no plugin runs", async () => {
		const data = {
			...base,
			id: "p-1",
			outline: [
				{
					kind: "block",
					plugin: "acme:notes",
					lang: "note",
					attributes: { by: "anna" },
					body: "Bring the keys",
				},
			],
		};
		const plain = await render(Page, { data } as never);
		await expect
			.element(plain.getByRole("group", { name: "note block" }))
			.toBeVisible();
		await expect.element(plain.getByText("Bring the keys")).toBeVisible();
		await plain.unmount();

		const runtime = new ClientRuntime([
			{
				id: "acme:notes",
				version: "1.0.0",
				manifest: {
					id: "acme:notes",
					version: "1.0.0",
				} as unknown as PluginManifest,
				entry: defineClient(({ ui }) =>
					ui.render("note", PropsProbe, { view: PropsProbe as never }),
				),
			},
		]);
		const viewed = await render(Provide, {
			props: { runtime, target: Page as never, props: { data } },
		});
		expect(
			JSON.parse(viewed.container.querySelector("[data-props]")!.textContent!),
		).toMatchObject({ protocolId: "p-1", version: "public" });
	});

	it("says so when the text is empty", async () => {
		const screen = await render(Page, {
			data: { ...base, outline: [] },
		} as never);
		await expect.element(screen.getByText(/no text yet/)).toBeVisible();
	});
});

import { defineClient, type PluginManifest } from "@tingbok/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../tests/helpers/axe.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import PropsProbe from "../../../tests/helpers/plugin-client/PropsProbe.svelte";
import Provide from "../../../tests/helpers/plugin-client/Provide.svelte";
import Throws from "../../../tests/helpers/plugin-client/Throws.svelte";
import {
	ClientRuntime,
	type LoadedClientPlugin,
} from "#lib/plugin-runtime/client/runtime.ts";
import type { BlockItem } from "./outline.ts";
import ReadBlock from "./ReadBlock.svelte";

useLocale("en");

const block: BlockItem = {
	kind: "block",
	plugin: "acme:notes",
	lang: "note",
	attributes: { by: ["anna", "bea"], pinned: true, reviewer: null },
	body: "Remember the keys\n",
};

const runtimeWith = (view: typeof PropsProbe | typeof Throws | undefined) =>
	new ClientRuntime([
		{
			id: "acme:notes",
			version: "1.0.0",
			manifest: {
				id: "acme:notes",
				version: "1.0.0",
			} as unknown as PluginManifest,
			entry: defineClient(({ ui }) =>
				ui.render("note", PropsProbe, { view: view as never }),
			),
		} satisfies LoadedClientPlugin,
	]);

const show = (
	runtime: ClientRuntime | undefined,
	over: Partial<BlockItem> = {},
) =>
	render(Provide, {
		props: {
			runtime,
			target: ReadBlock as never,
			props: {
				block: { ...block, ...over },
				protocolId: "p-1",
				version: "public",
			},
		},
	});

describe("a plugin's block where a protocol is read", () => {
	it("is shown by the plugin's view, with the data its server loaded", async () => {
		const screen = await show(runtimeWith(PropsProbe), {
			data: { title: "T" },
		});
		expect(
			JSON.parse(screen.container.querySelector("[data-props]")!.textContent!),
		).toEqual({
			lang: "note",
			attributes: block.attributes,
			body: block.body,
			data: { title: "T" },
			protocolId: "p-1",
			version: "public",
		});
	});

	it.each([
		["no plugin runs", undefined, {}],
		["the plugin has no view", runtimeWith(undefined), {}],
		["its data could not be loaded", runtimeWith(PropsProbe), { plain: true }],
	])("shows its fields and its text when %s", async (_why, runtime, over) => {
		const screen = await show(runtime, over);
		const region = screen.getByRole("group", { name: "note block" });
		await expect.element(region).toBeInTheDocument();
		const text = screen.container.textContent!;
		expect(text).toContain("anna, bea");
		expect(text).toContain("Remember the keys");
		expect(text).not.toContain("reviewer");
		expect(screen.container.querySelector("[data-props]")).toBeNull();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("shows neither a list of fields nor a text for a block that has none", async () => {
		const screen = await show(undefined, { attributes: {}, body: "\n" });
		expect(screen.container.querySelector("dl")).toBeNull();
		expect(screen.container.querySelectorAll("p")).toHaveLength(1);
	});

	it("falls back to the plain form when the view fails", async () => {
		const errors = vi.spyOn(console, "error").mockReturnValue();
		const screen = await show(runtimeWith(Throws));
		expect(screen.container.textContent).toContain("Remember the keys");
		errors.mockRestore();
	});
});

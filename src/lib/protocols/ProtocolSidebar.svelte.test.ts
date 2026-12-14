import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import Provide from "../../../tests/helpers/plugin-client/Provide.svelte";
import Text from "../../../tests/helpers/plugin-client/Text.svelte";
import { ClientRuntime } from "../plugin-runtime/client/runtime.ts";
import ProtocolSidebar from "./ProtocolSidebar.svelte";

useLocale("en");

/** A runtime whose one plugin adds `component` to the protocol sidebar, or no plugin at all. */
function runtimeWith(contributes: boolean) {
	const plugins = contributes
		? [
				{
					id: "acme:panel",
					version: "1.0.0",
					manifest: { id: "acme:panel", version: "1.0.0" } as never,
					entry: {
						kind: "client",
						setup: (ctx: { ui: { slot: (...args: unknown[]) => void } }) => {
							ctx.ui.slot("protocol.sidebar", Text, { order: 1 });
						},
					} as never,
				},
			]
		: [];
	return new ClientRuntime(plugins as never, undefined);
}

describe("ProtocolSidebar", () => {
	it("renders a labelled landmark with the panels a plugin contributes", async () => {
		const screen = await render(Provide, {
			props: {
				runtime: runtimeWith(true),
				target: ProtocolSidebar as never,
				props: { protocolId: "p-1", typeId: "t-1", canEdit: true },
			},
		});
		await expect
			.element(screen.getByRole("complementary", { name: "Protocol details" }))
			.toBeVisible();
	});

	it("renders no landmark when no plugin contributes a panel", async () => {
		const screen = await render(Provide, {
			props: {
				runtime: runtimeWith(false),
				target: ProtocolSidebar as never,
				props: { protocolId: "p-1", typeId: "t-1", canEdit: true },
			},
		});
		expect(screen.container.querySelector("aside")).toBeNull();
	});

	it("renders no landmark without a client runtime", async () => {
		const screen = await render(Provide, {
			props: {
				target: ProtocolSidebar as never,
				props: { protocolId: "p-1", typeId: "t-1", canEdit: false },
			},
		});
		expect(screen.container.querySelector("aside")).toBeNull();
	});
});

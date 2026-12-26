import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import Provide from "../../../tests/helpers/plugin-client/Provide.svelte";
import Text from "../../../tests/helpers/plugin-client/Text.svelte";
import "../../app.css";
import Nothing from "../../../tests/helpers/plugin-client/Nothing.svelte";
import PropsProbe from "../../../tests/helpers/plugin-client/PropsProbe.svelte";
import { runtimeWithSlots } from "../../../tests/helpers/plugin-client/slots.ts";
import { ClientRuntime } from "../plugin-runtime/client/runtime.ts";
import ProtocolSidebar from "./ProtocolSidebar.svelte";

useLocale("en");

const panelProps = {
	protocolId: "p-1",
	typeId: "t-1",
	status: "published",
	canEdit: false,
	canReadInternal: true,
	editing: false,
};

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
				props: panelProps,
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
				props: panelProps,
			},
		});
		expect(screen.container.querySelector("aside")).toBeNull();
	});

	it("renders no landmark without a client runtime", async () => {
		const screen = await render(Provide, {
			props: {
				target: ProtocolSidebar as never,
				props: panelProps,
			},
		});
		expect(screen.container.querySelector("aside")).toBeNull();
	});

	it("hands the panels the protocol, the reader's rights and whether the editors are open", async () => {
		const screen = await render(Provide, {
			props: {
				runtime: runtimeWithSlots({ "protocol.sidebar": PropsProbe }),
				target: ProtocolSidebar as never,
				props: panelProps,
			},
		});
		const probe = screen.container.querySelector("[data-props]")!;
		expect(JSON.parse(probe.textContent!)).toEqual(panelProps);
	});

	it("hides the landmark when no panel has something to show this reader", async () => {
		const screen = await render(Provide, {
			props: {
				runtime: runtimeWithSlots({ "protocol.sidebar": Nothing }),
				target: ProtocolSidebar as never,
				props: panelProps,
			},
		});
		const aside = screen.container.querySelector("aside")!;
		expect(getComputedStyle(aside).display).toBe("none");
	});
});

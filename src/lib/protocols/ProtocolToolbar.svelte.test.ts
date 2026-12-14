import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import Provide from "../../../tests/helpers/plugin-client/Provide.svelte";
import Text from "../../../tests/helpers/plugin-client/Text.svelte";
import { ClientRuntime } from "../plugin-runtime/client/runtime.ts";
import ProtocolToolbar from "./ProtocolToolbar.svelte";

useLocale("en");

/** A runtime whose one plugin adds an action to the protocol toolbar, or no plugin at all. */
function runtimeWith(contributes: boolean) {
	const plugins = contributes
		? [
				{
					id: "acme:print",
					version: "1.0.0",
					manifest: { id: "acme:print", version: "1.0.0" } as never,
					entry: {
						kind: "client",
						setup: (ctx: { ui: { slot: (...args: unknown[]) => void } }) => {
							ctx.ui.slot("protocol.toolbar", Text, { order: 1 });
						},
					} as never,
				},
			]
		: [];
	return new ClientRuntime(plugins as never, undefined);
}

describe("ProtocolToolbar", () => {
	it("renders a labelled group with the actions a plugin contributes", async () => {
		const screen = await render(Provide, {
			props: {
				runtime: runtimeWith(true),
				target: ProtocolToolbar as never,
				props: { protocolId: "p-1", hasInternal: false, canEdit: true },
			},
		});
		await expect
			.element(screen.getByRole("group", { name: "Protocol actions" }))
			.toBeInTheDocument();
	});

	it("renders no group when no plugin contributes an action", async () => {
		const screen = await render(Provide, {
			props: {
				runtime: runtimeWith(false),
				target: ProtocolToolbar as never,
				props: { protocolId: "p-1", hasInternal: false, canEdit: true },
			},
		});
		expect(screen.container.querySelector("[role='group']")).toBeNull();
	});

	it("renders no group without a client runtime", async () => {
		const screen = await render(Provide, {
			props: {
				target: ProtocolToolbar as never,
				props: { protocolId: "p-1", hasInternal: true, canEdit: false },
			},
		});
		expect(screen.container.querySelector("[role='group']")).toBeNull();
	});
});

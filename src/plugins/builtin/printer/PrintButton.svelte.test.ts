import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import "../../../app.css";
import Provide from "../../../../tests/helpers/plugin-client/Provide.svelte";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { ClientRuntime } from "../../../lib/plugin-runtime/client/runtime.ts";
import client from "./client.ts";
import PrintButton from "./PrintButton.svelte";

vi.mock("./i18n.gen.js", async () => {
	const { englishMessages } =
		await import("../../../../tests/helpers/plugin-samples.ts");
	const { default: messages } = await import("./messages/english.ts");
	const texts = Object.fromEntries(
		Object.entries(messages).map(([key, value]) => [
			key,
			typeof value === "string" ? value : value.message,
		]),
	);
	return englishMessages(texts);
});

beforeEach(() =>
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 })),
);
afterEach(() => setContextProvider(() => undefined));

/** Renders the button with a server that answers the printer list as `printers` says (or refuses). */
async function showWith(printers: (() => Promise<unknown>) | undefined) {
	const call = vi.fn(async (_plugin: string, action: string) =>
		action === "printers" ? (printers ? printers() : []) : {},
	);
	const runtime = new ClientRuntime(
		[
			{
				id: "builtin:printer",
				version: "0.1.0",
				manifest: { id: "builtin:printer", version: "0.1.0" } as never,
				entry: client as never,
			},
		] as never,
		call as never,
	);
	const screen = await render(Provide, {
		props: {
			runtime,
			scope: "builtin:printer",
			target: PrintButton as never,
			props: { protocolId: "proto-1", hasInternal: false },
		},
	});
	await vi.waitFor(() =>
		expect(call).toHaveBeenCalledWith("builtin:printer", "printers", {}),
	);
	// The button appears (or not) once the list has been read; let that state settle.
	await new Promise((resolve) => setTimeout(resolve, 20));
	return screen;
}

describe("PrintButton", () => {
	it("is not shown while no printer is configured for the user", async () => {
		const screen = await showWith(undefined);
		await expect
			.element(screen.getByRole("button", { name: "Print", exact: true }))
			.not.toBeInTheDocument();
	});

	it("is not shown when the printers cannot be read", async () => {
		const screen = await showWith(() => Promise.reject(new Error("forbidden")));
		await expect
			.element(screen.getByRole("button", { name: "Print", exact: true }))
			.not.toBeInTheDocument();
	});

	it("opens the print dialog and closes it again", async () => {
		const call = vi.fn(async (_plugin: string, action: string) =>
			action === "printers"
				? [{ id: "office", name: "Office", isDefault: true }]
				: {},
		);
		const runtime = new ClientRuntime(
			[
				{
					id: "builtin:printer",
					version: "0.1.0",
					manifest: { id: "builtin:printer", version: "0.1.0" } as never,
					entry: client as never,
				},
			] as never,
			call as never,
		);
		const screen = await render(Provide, {
			props: {
				runtime,
				scope: "builtin:printer",
				target: PrintButton as never,
				props: { protocolId: "proto-1", hasInternal: false },
			},
		});
		await screen.getByRole("button", { name: "Print", exact: true }).click();
		await expect
			.element(screen.getByRole("dialog", { name: "Print" }))
			.toBeVisible();
		await screen.getByRole("button", { name: "Cancel" }).click();
		await expect
			.element(screen.getByRole("dialog", { name: "Print" }))
			.not.toBeInTheDocument();
	});
});

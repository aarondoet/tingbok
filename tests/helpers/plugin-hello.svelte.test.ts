/*
 * The sample plugin's page (`example:hello`) rendered as a component: its own texts come from the
 * plugin's messages (replaced by references, see plugin-samples.ts), the SDK's components use the
 * core messages, and the page passes axe in both themes.
 */
import { describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import Hello from "../fixtures/plugins/example-hello/Hello.svelte";
import { expectNoAxeViolationsInBothThemes } from "./axe.ts";
import { useLocale } from "./i18n.ts";

// vi.mock is hoisted above the imports, so the factory imports the helper itself.
vi.mock("../fixtures/plugins/example-hello/i18n.gen.js", async () => {
	const { sampleMessages } = await import("./plugin-samples.ts");
	return sampleMessages("plugin_example_hello_", [
		"title",
		"description",
		"reset_title",
		"reset_button",
	]);
});

useLocale("en");

describe("the example:hello page", () => {
	it("renders its heading, text and link, accessible in both themes", async () => {
		const screen = await render(Hello);
		await expect
			.element(
				screen.getByRole("heading", {
					level: 1,
					name: "plugin_example_hello_title",
				}),
			)
			.toBeVisible();
		await expect
			.element(
				screen.getByText("plugin_example_hello_description", { exact: false }),
			)
			.toBeVisible();
		await expect
			.element(screen.getByRole("link", { name: "plugin_example_hello_title" }))
			.toHaveAttribute("href", "/hello");
		await expectNoAxeViolationsInBothThemes(document.body);
	});

	it("asks before the reset, named by its title, and closes on Cancel without resetting", async () => {
		const screen = await render(Hello);
		await userEvent.click(
			screen.getByRole("button", { name: "plugin_example_hello_reset_button" }),
		);
		const dialog = screen.getByRole("dialog", {
			name: "plugin_example_hello_reset_title",
		});
		await expect.element(dialog).toBeVisible();
		await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
		await expect.element(dialog).not.toBeInTheDocument();
	});
});

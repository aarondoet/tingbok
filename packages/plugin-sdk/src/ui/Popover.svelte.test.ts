import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import Example from "./Popover.example.svelte";

useLocale("en");

describe("Popover", () => {
	it("opens below its button, named, and closes on Escape with the focus back", async () => {
		const screen = await render(Example);
		const button = screen.getByRole("button", { name: "Filter" });
		await expect.element(button).toHaveAttribute("aria-haspopup", "dialog");
		await userEvent.click(button);
		const layer = screen.getByRole("dialog", { name: "Filter" });
		await expect.element(layer).toBeVisible();
		expect(button.element().getAttribute("popovertarget")).toBe(
			layer.element().id,
		);
		const below =
			layer.element().getBoundingClientRect().top >=
			button.element().getBoundingClientRect().bottom;
		expect(below).toBe(true);
		await expectNoAxeViolationsInBothThemes(document.body);
		await userEvent.tab();
		expect(document.activeElement).toBe(
			screen.getByRole("textbox", { name: "Title contains" }).element(),
		);
		const element = layer.element();
		await userEvent.keyboard("{Escape}");
		expect(element.matches(":popover-open")).toBe(false);
		expect(document.activeElement).toBe(button.element());
	});

	it("closes on a click outside", async () => {
		const screen = await render(Example);
		await screen.getByRole("button", { name: "Filter" }).click();
		await userEvent.click(document.body, { position: { x: 400, y: 400 } });
		await expect
			.element(screen.getByRole("dialog", { includeHidden: true }))
			.not.toBeVisible();
	});
});

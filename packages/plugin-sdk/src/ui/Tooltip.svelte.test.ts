import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import Example from "./Tooltip.example.svelte";

useLocale("en");

const tip = (screen: Awaited<ReturnType<typeof render>>) =>
	screen.getByRole("tooltip", { includeHidden: true });

describe("Tooltip", () => {
	it("describes its trigger and shows while it has the focus", async () => {
		const screen = await render(Example);
		const button = screen.getByRole("button", { name: "Close" });
		await userEvent.tab();
		await expect.element(tip(screen)).toBeVisible();
		await expect
			.element(button)
			.toHaveAccessibleDescription("Closes without saving");
		await expectNoAxeViolationsInBothThemes(document.body);
		await userEvent.keyboard("{Escape}");
		await expect.element(tip(screen)).not.toBeVisible();
		await userEvent.keyboard("{Enter}");
		await userEvent.tab();
		await expect.element(tip(screen)).not.toBeVisible();
	});

	it("shows on hover after a wait and stays while the pointer is on it", async () => {
		const screen = await render(Example);
		const button = screen.getByRole("button", { name: "Close" });
		await userEvent.hover(button);
		await expect.element(tip(screen)).toBeVisible();
		await userEvent.hover(tip(screen));
		await expect.element(tip(screen)).toBeVisible();
		await userEvent.hover(document.body, { position: { x: 400, y: 400 } });
		await expect.element(tip(screen)).not.toBeVisible();
		await userEvent.hover(button);
		await expect.element(tip(screen)).toBeVisible();
		button.element().focus();
		await expect.element(tip(screen)).toBeVisible();
		await userEvent.unhover(button);
		await expect.element(tip(screen)).not.toBeVisible();
	});

	it("is not shown for touch", async () => {
		const screen = await render(Example);
		const wrapper = screen.getByRole("button").element().parentElement!;
		wrapper.dispatchEvent(
			new PointerEvent("pointerenter", { pointerType: "touch" }),
		);
		await new Promise((resolve) => setTimeout(resolve, 500));
		await expect.element(tip(screen)).not.toBeVisible();
		screen.unmount();
	});
});

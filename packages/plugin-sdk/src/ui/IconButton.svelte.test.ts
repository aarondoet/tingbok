import { describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import Example from "./IconButton.example.svelte";

describe("IconButton", () => {
	it("is named by its label and hides the icon", async () => {
		const screen = await render(Example);
		const button = screen.getByRole("button", { name: "Close", exact: true });
		await expect.element(button).toHaveAttribute("type", "button");
		expect(
			button.element().querySelector("[aria-hidden=true] svg"),
		).not.toBeNull();
		await expect
			.element(screen.getByRole("button", { name: "Close (unavailable)" }))
			.toBeDisabled();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("is a 24 px square with a mouse and 44 px with touch", async () => {
		const screen = await render(Example);
		const button = screen
			.getByRole("button", { name: "Close", exact: true })
			.element();
		await forEachPointer(async (mode) => {
			const { width, height } = button.getBoundingClientRect();
			const size = mode === "coarse" ? 44 : 24;
			expect(width).toBe(size);
			expect(height).toBe(size);
		});
	});

	it("is pressed with the keyboard", async () => {
		const screen = await render(Example);
		const onclick = vi.fn();
		screen
			.getByRole("button", { name: "Close", exact: true })
			.element()
			.addEventListener("click", onclick);
		await userEvent.tab();
		await userEvent.keyboard("{Enter}");
		expect(onclick).toHaveBeenCalledOnce();
	});
});

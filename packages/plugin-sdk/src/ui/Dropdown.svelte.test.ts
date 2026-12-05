import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import Example from "./Dropdown.example.svelte";

const focused = () => document.activeElement?.textContent?.trim();

describe("Dropdown", () => {
	it("opens a named menu with the focus on its first item", async () => {
		const screen = await render(Example);
		const button = screen.getByRole("button", { name: "Actions" });
		await expect.element(button).toHaveAttribute("aria-haspopup", "menu");
		button.element().focus();
		await userEvent.keyboard("{Enter}");
		const menu = screen.getByRole("menu", { name: "Protocol actions" });
		await expect.element(menu).toBeVisible();
		expect(focused()).toBe("Show history");
		await expect
			.element(screen.getByRole("menuitem", { name: "Show history" }))
			.toHaveAttribute("href", "#history");
		await expectNoAxeViolationsInBothThemes(document.body);
	});

	it("moves with the arrow keys, Home and End, skipping disabled items", async () => {
		const screen = await render(Example);
		await screen.getByRole("button", { name: "Actions" }).click();
		await userEvent.keyboard("{ArrowDown}");
		expect(focused()).toBe("Duplicate");
		await userEvent.keyboard("{ArrowDown}");
		expect(focused()).toBe("Delete…");
		await userEvent.keyboard("{ArrowDown}");
		expect(focused()).toBe("Show history");
		await userEvent.keyboard("{ArrowUp}");
		expect(focused()).toBe("Delete…");
		await userEvent.keyboard("{Home}");
		expect(focused()).toBe("Show history");
		await userEvent.keyboard("{End}");
		expect(focused()).toBe("Delete…");
		await userEvent.keyboard("x");
		expect(focused()).toBe("Delete…");
	});

	it("runs an item and closes, giving the focus back", async () => {
		const screen = await render(Example);
		const button = screen.getByRole("button", { name: "Actions" });
		await button.click();
		await userEvent.keyboard("{ArrowDown}{Enter}");
		await expect
			.element(screen.getByTestId("chosen"))
			.toHaveTextContent("duplicate");
		await expect.element(screen.getByRole("menu")).not.toBeInTheDocument();
		expect(document.activeElement).toBe(button.element());
		await button.click();
		await screen.getByRole("menuitem", { name: "Delete…" }).click();
		await expect
			.element(screen.getByTestId("chosen"))
			.toHaveTextContent("delete");
		const item = screen.getByRole("menuitem", {
			name: "Delete…",
			includeHidden: true,
		});
		expect(item.element().className).toContain("text-danger-700");
	});

	it("closes on Escape and Tab", async () => {
		const screen = await render(Example);
		const button = screen.getByRole("button", { name: "Actions" });
		await button.click();
		await userEvent.keyboard("{Escape}");
		await expect.element(screen.getByRole("menu")).not.toBeInTheDocument();
		expect(document.activeElement).toBe(button.element());
		await button.click();
		await userEvent.keyboard("{Tab}");
		await expect.element(screen.getByRole("menu")).not.toBeInTheDocument();
	});

	it("has compact items for the mouse and large ones for touch", async () => {
		const screen = await render(Example);
		await screen.getByRole("button", { name: "Actions" }).click();
		const item = screen.getByRole("menuitem", { name: "Duplicate" }).element();
		await forEachPointer(async (mode) => {
			expect(item.getBoundingClientRect().height).toBe(
				mode === "coarse" ? 44 : 28,
			);
		});
	});
});

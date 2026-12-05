import { createRawSnippet } from "svelte";
import { describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import Example from "./Button.example.svelte";
import Button from "./Button.svelte";

const text = (value: string) =>
	createRawSnippet(() => ({ render: () => `<span>${value}</span>` }));

describe("Button", () => {
	it("renders each colour, accessible in both themes", async () => {
		const screen = await render(Example);
		const save = screen.getByRole("button", { name: "Save" }).element();
		const cancel = screen.getByRole("button", { name: "Cancel" }).element();
		const del = screen
			.getByRole("button", { name: "Delete protocol" })
			.element();
		expect(save.className).toContain("bg-primary-700");
		expect(cancel.className).toContain("border-control");
		expect(del.className).toContain("bg-danger-700");
		await expect
			.element(screen.getByRole("button", { name: "Publishing…" }))
			.toBeDisabled();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("shows the pointer cursor unless it is disabled", async () => {
		const screen = await render(Example);
		const cursor = (name: string) =>
			getComputedStyle(screen.getByRole("button", { name }).element()).cursor;
		expect(cursor("Save")).toBe("pointer");
		expect(cursor("Publishing…")).toBe("not-allowed");
	});

	it("is compact with a mouse and 44 px with touch", async () => {
		const screen = await render(Button, { children: text("Go") });
		const button = screen.getByRole("button").element();
		await forEachPointer(async (mode) => {
			const { width, height } = button.getBoundingClientRect();
			const min = mode === "coarse" ? 44 : 24;
			expect(height).toBeGreaterThanOrEqual(min);
			expect(width).toBeGreaterThanOrEqual(min);
			if (mode === "fine") expect(height).toBeLessThan(44);
		});
	});

	it("is pressed with the keyboard, shows focus and merges classes", async () => {
		const onclick = vi.fn();
		const screen = await render(Button, {
			type: "button",
			class: "w-full",
			onclick,
			children: text("Go"),
		});
		await userEvent.tab();
		const button = screen.getByRole("button", { name: "Go" }).element();
		expect(document.activeElement).toBe(button);
		expect(getComputedStyle(button).outlineStyle).toBe("solid");
		await userEvent.keyboard("{Enter}");
		await userEvent.keyboard(" ");
		expect(onclick).toHaveBeenCalledTimes(2);
		expect(button.className).toContain("w-full");
	});

	it("submits its form by default", async () => {
		const screen = await render(Button, { children: text("Send") });
		expect(
			(screen.getByRole("button").element() as HTMLButtonElement).type,
		).toBe("submit");
	});
});

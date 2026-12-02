import { createRawSnippet } from "svelte";
import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import Example from "./Tabs.example.svelte";
import Tabs from "./Tabs.svelte";

const panel = createRawSnippet((tab: () => { label: string }) => ({
	render: () => `<p>${tab().label} panel</p>`,
}));

describe("Tabs", () => {
	it("shows the selected tab's panel, accessible in both themes", async () => {
		const screen = await render(Example);
		await expect
			.element(screen.getByRole("tablist", { name: "Protocol" }))
			.toBeVisible();
		const text = screen.getByRole("tab", { name: "Text" });
		await expect.element(text).toHaveAttribute("aria-selected", "true");
		await expect
			.element(screen.getByRole("tabpanel", { name: "Text" }))
			.toBeVisible();
		await expect
			.element(
				screen.getByRole("tabpanel", { name: "History", includeHidden: true }),
			)
			.not.toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("moves with the arrow keys, Home and End, wrapping around", async () => {
		const screen = await render(Example);
		await userEvent.tab();
		const selected = () =>
			screen.container
				.querySelector('[aria-selected="true"]')
				?.textContent?.trim();
		await userEvent.keyboard("{ArrowRight}");
		expect(selected()).toBe("History");
		expect(document.activeElement?.textContent?.trim()).toBe("History");
		await userEvent.keyboard("{End}{ArrowRight}");
		expect(selected()).toBe("Text");
		await userEvent.keyboard("{ArrowLeft}");
		expect(selected()).toBe("Attachments");
		await userEvent.keyboard("{Home}{ArrowLeft}{ArrowLeft}");
		expect(selected()).toBe("History");
		await userEvent.keyboard("x");
		expect(selected()).toBe("History");
		await userEvent.tab();
		expect(document.activeElement?.getAttribute("role")).toBe("tabpanel");
	});

	it("follows the reading direction for the arrow keys", async () => {
		document.documentElement.dir = "rtl";
		try {
			const screen = await render(Example);
			await userEvent.tab();
			await userEvent.keyboard("{ArrowLeft}");
			await expect
				.element(screen.getByRole("tab", { name: "History" }))
				.toHaveAttribute("aria-selected", "true");
			await userEvent.keyboard("{ArrowRight}");
			await expect
				.element(screen.getByRole("tab", { name: "Text" }))
				.toHaveAttribute("aria-selected", "true");
		} finally {
			document.documentElement.dir = "ltr";
		}
	});

	it("selects with a click, falls back to the first tab, and grows for touch", async () => {
		const screen = await render(Tabs, {
			label: "Views",
			tabs: [
				{ id: "a", label: "A" },
				{ id: "b", label: "B" },
			],
			selected: "missing",
			class: "mt-1",
			panel,
		});
		await expect
			.element(screen.getByRole("tab", { name: "A" }))
			.toHaveAttribute("aria-selected", "true");
		await screen.getByRole("tab", { name: "B" }).click();
		await expect
			.element(screen.getByRole("tabpanel"))
			.toHaveTextContent("B panel");
		const tab = screen.getByRole("tab", { name: "A" }).element();
		await forEachPointer(async (mode) => {
			expect(tab.getBoundingClientRect().height).toBeGreaterThanOrEqual(
				mode === "coarse" ? 44 : 24,
			);
		});
	});
});

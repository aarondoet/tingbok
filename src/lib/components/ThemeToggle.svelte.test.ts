import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolations } from "../../../tests/helpers/axe.ts";
import { forEachPointer } from "../../../tests/helpers/pointer.ts";
import { setContextProvider } from "#lib/i18n/runtime.ts";
import "../../app.css";
import ThemeToggle from "./ThemeToggle.svelte";
import Example from "./ThemeToggle.example.svelte";

const root = document.documentElement;

beforeEach(() => {
	localStorage.clear();
	delete root.dataset.theme;
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 }));
});
afterEach(() => {
	localStorage.clear();
	delete root.dataset.theme;
	setContextProvider(() => undefined);
});

const button = (screen: Awaited<ReturnType<typeof render>>) =>
	screen.getByRole("button", { name: /^Theme: / });

describe("ThemeToggle", () => {
	it("starts from the stored choice", async () => {
		localStorage.setItem("theme", "dark");
		const screen = await render(ThemeToggle);
		await expect
			.element(screen.getByRole("button", { name: "Theme: dark" }))
			.toBeVisible();
	});

	it("cycles through system, light and dark, storing and applying each", async () => {
		const screen = await render(ThemeToggle);
		const toggle = button(screen);
		await expect.element(toggle).toHaveAccessibleName("Theme: as the system");
		await expect
			.element(toggle)
			.toHaveAttribute("title", "Theme: as the system");
		const icon = () =>
			toggle.element().querySelector("path")!.getAttribute("d");
		const systemIcon = icon();
		await toggle.click();
		await expect.element(toggle).toHaveAccessibleName("Theme: light");
		expect(localStorage.getItem("theme")).toBe("light");
		expect(root.dataset.theme).toBe("light");
		const lightIcon = icon();
		expect(lightIcon).not.toBe(systemIcon);
		await toggle.click();
		await expect.element(toggle).toHaveAccessibleName("Theme: dark");
		expect(localStorage.getItem("theme")).toBe("dark");
		expect(root.dataset.theme).toBe("dark");
		expect(icon()).not.toBe(lightIcon);
		expect(icon()).not.toBe(systemIcon);
		await toggle.click();
		await expect.element(toggle).toHaveAccessibleName("Theme: as the system");
		expect(localStorage.getItem("theme")).toBeNull();
		expect(root.dataset.theme).toBeUndefined();
		expect(document.cookie).not.toContain("theme");
	});

	it("works with the keyboard", async () => {
		const screen = await render(ThemeToggle);
		await userEvent.tab();
		expect(document.activeElement).toBe(button(screen).element());
		await userEvent.keyboard("{Enter}");
		await expect.element(button(screen)).toHaveAccessibleName("Theme: light");
		await userEvent.keyboard(" ");
		await expect.element(button(screen)).toHaveAccessibleName("Theme: dark");
	});

	it("follows a change made in another tab, and ignores other keys", async () => {
		const screen = await render(ThemeToggle);
		localStorage.setItem("theme", "dark");
		dispatchEvent(new StorageEvent("storage", { key: "other" }));
		await expect
			.element(button(screen))
			.toHaveAccessibleName("Theme: as the system");
		dispatchEvent(new StorageEvent("storage", { key: "theme" }));
		await expect.element(button(screen)).toHaveAccessibleName("Theme: dark");
		expect(root.dataset.theme).toBe("dark");
		localStorage.clear();
		dispatchEvent(new StorageEvent("storage", { key: null }));
		await expect
			.element(button(screen))
			.toHaveAccessibleName("Theme: as the system");
		expect(root.dataset.theme).toBeUndefined();
	});

	it("stops listening when removed", async () => {
		const screen = await render(ThemeToggle);
		screen.unmount();
		localStorage.setItem("theme", "dark");
		dispatchEvent(new StorageEvent("storage", { key: "theme" }));
		expect(root.dataset.theme).toBeUndefined();
	});

	it("is compact for the mouse, large for touch, and accessible in both themes", async () => {
		const screen = await render(ThemeToggle);
		const toggle = button(screen).element();
		await forEachPointer(async (mode) => {
			const { width, height } = toggle.getBoundingClientRect();
			const min = mode === "coarse" ? 44 : 24;
			expect(height).toBeGreaterThanOrEqual(min);
			expect(width).toBeGreaterThanOrEqual(min);
			if (mode === "fine") expect(height).toBeLessThan(44);
		});
		for (const theme of ["light", "dark"]) {
			root.dataset.theme = theme;
			await expectNoAxeViolations(screen.container);
		}
	});

	it("renders its gallery example", async () => {
		const screen = await render(Example);
		await expect.element(button(screen)).toBeVisible();
		await expectNoAxeViolations(screen.container);
	});
});

import { afterEach, beforeEach, describe, expect, it } from "vitest";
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

describe("ThemeToggle", () => {
	it("starts from the stored choice", async () => {
		localStorage.setItem("theme", "dark");
		const screen = await render(ThemeToggle);
		await expect.element(screen.getByLabelText("Theme")).toHaveValue("dark");
	});

	it("stores and applies light, dark and system", async () => {
		const screen = await render(ThemeToggle);
		const select = screen.getByLabelText("Theme");
		await expect.element(select).toHaveValue("system");
		await select.selectOptions("dark");
		expect(localStorage.getItem("theme")).toBe("dark");
		expect(root.dataset.theme).toBe("dark");
		await select.selectOptions("light");
		expect(root.dataset.theme).toBe("light");
		await select.selectOptions("system");
		expect(localStorage.getItem("theme")).toBeNull();
		expect(root.dataset.theme).toBeUndefined();
		expect(document.cookie).not.toContain("theme");
	});

	it("follows a change made in another tab, and ignores other keys", async () => {
		const screen = await render(ThemeToggle);
		localStorage.setItem("theme", "dark");
		dispatchEvent(new StorageEvent("storage", { key: "other" }));
		await expect.element(screen.getByLabelText("Theme")).toHaveValue("system");
		dispatchEvent(new StorageEvent("storage", { key: "theme" }));
		await expect.element(screen.getByLabelText("Theme")).toHaveValue("dark");
		expect(root.dataset.theme).toBe("dark");
		localStorage.clear();
		dispatchEvent(new StorageEvent("storage", { key: null }));
		await expect.element(screen.getByLabelText("Theme")).toHaveValue("system");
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
		const select = screen.getByLabelText("Theme");
		await forEachPointer(async (mode) => {
			const { height } = select.element().getBoundingClientRect();
			expect(height).toBeGreaterThanOrEqual(mode === "coarse" ? 44 : 24);
			if (mode === "fine") expect(height).toBeLessThan(44);
		});
		for (const theme of ["light", "dark"]) {
			root.dataset.theme = theme;
			await expectNoAxeViolations(screen.container);
		}
	});

	it("renders its gallery example", async () => {
		const screen = await render(Example);
		await expect.element(screen.getByLabelText("Theme")).toBeVisible();
		await expectNoAxeViolations(screen.container);
	});
});

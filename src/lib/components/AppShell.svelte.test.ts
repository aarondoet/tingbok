import { afterEach, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import Harness from "../../../tests/fixtures/ui/AppShellHarness.svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../tests/helpers/axe.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { forEachPointer } from "../../../tests/helpers/pointer.ts";

const wide = () => page.viewport(1024, 768);
const narrow = () => page.viewport(375, 700);

afterEach(wide);

describe("AppShell in English", () => {
	useLocale("en");

	it("on wide screens shows the navigation in the header and the sidebar beside the content", async () => {
		await wide();
		const screen = await render(Harness);
		const nav = screen.getByRole("navigation", { name: "Main" });
		await expect.element(nav).toBeVisible();
		await expect
			.element(nav.getByRole("link", { name: "Protocols" }))
			.toHaveAttribute("aria-current", "page");
		expect(
			nav
				.getByRole("link")
				.all()
				.map((l) => l.element().getAttribute("href")),
		).toEqual(["#dashboard", "#protocols", "#todos"]);
		await expect
			.element(screen.getByRole("complementary", { name: "Administration" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("link", { name: "Account" }))
			.toBeVisible();
		await expect.element(screen.getByText("Menu")).not.toBeVisible();
		await expect
			.element(screen.getByRole("main"))
			.toHaveAttribute("id", "main");
		await expect.element(screen.getByRole("banner")).toBeVisible();
		await expect
			.element(screen.getByRole("contentinfo"))
			.toHaveTextContent("Version 1.0.0");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("on small screens collapses navigation, sidebar and user area into the menu", async () => {
		await narrow();
		const screen = await render(Harness);
		const menu = screen.getByText("Menu");
		await expect.element(menu).toBeVisible();
		expect(screen.getByRole("navigation", { name: "Main" }).query()).toBeNull();
		await menu.click();
		const nav = screen.getByRole("navigation", { name: "Main" });
		await expect.element(nav).toBeVisible();
		await expect
			.element(screen.getByRole("complementary", { name: "Administration" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("link", { name: "Account" }))
			.toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
		await nav.getByRole("link", { name: "Todos" }).click();
		expect(screen.container.querySelector("details")?.open).toBe(false);
	});

	it("opens the menu with the keyboard and closes it with Escape, returning the focus", async () => {
		await narrow();
		const screen = await render(Harness);
		await userEvent.tab();
		await userEvent.tab();
		const summary = screen.container.querySelector("summary")!;
		expect(document.activeElement).toBe(summary);
		await userEvent.keyboard("{Enter}");
		const details = screen.container.querySelector("details")!;
		expect(details.open).toBe(true);
		await userEvent.tab();
		expect(document.activeElement?.textContent).toBe("Dashboard");
		await userEvent.keyboard("{Escape}");
		expect(details.open).toBe(false);
		expect(document.activeElement).toBe(summary);
		await userEvent.keyboard("{Escape}");
		expect(details.open).toBe(false);
		await userEvent.keyboard("a");
		await summary.click();
		await screen.getByRole("main").click();
		expect(details.open).toBe(true);
	});

	it("works without the optional parts", async () => {
		await wide();
		const screen = await render(Harness, { withExtras: false });
		expect(screen.getByRole("complementary").query()).toBeNull();
		expect(screen.getByRole("contentinfo").query()).toBeNull();
		await expect
			.element(screen.getByRole("navigation", { name: "Main" }))
			.toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("meets the target size for mouse and touch", async () => {
		await wide();
		const screen = await render(Harness);
		const link = screen.getByRole("link", { name: "Dashboard" }).element();
		await forEachPointer(async (mode) => {
			expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(
				mode === "coarse" ? 44 : 24,
			);
		});
		await narrow();
		const summary = screen.container.querySelector("summary")!;
		await forEachPointer(async (mode) => {
			expect(summary.getBoundingClientRect().height).toBeGreaterThanOrEqual(
				mode === "coarse" ? 44 : 24,
			);
		});
	});
});

describe("AppShell in German", () => {
	useLocale("de");

	it("translates the menu and the navigation's name", async () => {
		await narrow();
		const screen = await render(Harness);
		await screen.getByText("Menü").click();
		await expect
			.element(screen.getByRole("navigation", { name: "Haupt" }))
			.toBeVisible();
	});
});

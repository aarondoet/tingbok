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
			.element(screen.getByRole("link", { name: "Account bar" }))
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

	it("lists the groups of the sidebar under their names, and further content below", async () => {
		await wide();
		const screen = await render(Harness, { withGroups: true });
		const sidebar = screen.getByRole("complementary", {
			name: "Administration",
		});
		await expect
			.element(
				sidebar
					.getByRole("list", { name: "Guides" })
					.getByRole("link", { name: "Webhooks" }),
			)
			.toHaveAttribute("href", "#webhooks");
		await expect.element(sidebar.getByText("Further help")).toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("shows the search field in the bar on wide screens", async () => {
		await wide();
		const screen = await render(Harness, { withSearch: true });
		await expect.element(screen.getByRole("search")).toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("keeps the search field out of the menu on small screens, where its Search entry leads to the page", async () => {
		await narrow();
		const screen = await render(Harness, { withSearch: true });
		await screen.getByText("Menu").click();
		expect(
			screen.container
				.querySelector("details")
				?.querySelector('[role="search"]'),
		).toBeNull();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("opens the More menu of the navbar with its entries", async () => {
		await wide();
		const screen = await render(Harness);
		const more = screen.getByRole("button", { name: "More" });
		await more.click();
		await expect
			.element(screen.getByRole("menuitem", { name: "Meeting types" }))
			.toHaveAttribute("href", "#types");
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
			.element(screen.getByRole("link", { name: "Account menu" }))
			.toBeVisible();
		await expect
			.element(nav.getByRole("link", { name: "Meeting types" }))
			.toHaveAttribute("href", "#types");
		await expectNoAxeViolationsInBothThemes(screen.container);
		await nav.getByRole("link", { name: "Todos" }).click();
		expect(screen.container.querySelector("details")?.open).toBe(false);
	});

	it("opens the menu with the keyboard and closes it with Escape, returning the focus", async () => {
		await narrow();
		const screen = await render(Harness);
		await userEvent.tab();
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
		expect(details.open).toBe(true);
		// A click inside the open menu that is not on a link keeps it open.
		await page
			.elementLocator(details.querySelector("div")!)
			.click({ position: { x: 2, y: 2 } });
		expect(details.open).toBe(true);
	});

	it("closes the menu on a click outside it", async () => {
		await narrow();
		const screen = await render(Harness);
		const details = screen.container.querySelector("details")!;
		await screen.getByText("Menu").click();
		expect(details.open).toBe(true);
		await screen.getByRole("main").click();
		expect(details.open).toBe(false);
		await screen.getByRole("main").click();
		expect(details.open).toBe(false);
	});

	it("starts with a skip link that shows on focus and moves the focus to the main content", async () => {
		await wide();
		const screen = await render(Harness);
		const skip = screen.getByRole("link", { name: "Skip to main content" });
		expect(skip.element().getBoundingClientRect().width).toBeLessThanOrEqual(1);
		await userEvent.tab();
		expect(document.activeElement).toBe(skip.element());
		await expect.element(skip).toHaveAttribute("href", "#main");
		await forEachPointer(async (mode) => {
			const box = skip.element().getBoundingClientRect();
			expect(box.height).toBeGreaterThanOrEqual(mode === "coarse" ? 44 : 24);
			expect(box.width).toBeGreaterThanOrEqual(24);
		});
		await expectNoAxeViolationsInBothThemes(screen.container);
		await userEvent.keyboard("{Enter}");
		await expect.element(screen.getByRole("main")).toHaveFocus();
		await userEvent.tab();
		expect(
			screen.getByRole("main").element().contains(document.activeElement),
		).toBe(false);
	});

	it("keeps the content at most 72rem wide and centred, with side margins", async () => {
		await page.viewport(1800, 900);
		const screen = await render(Harness, { withExtras: false });
		const main = screen.getByRole("main").element();
		const content = main.firstElementChild!.getBoundingClientRect();
		const box = main.getBoundingClientRect();
		expect(content.width).toBe(1152);
		expect(
			Math.abs(content.left - box.left - (box.right - content.right)),
		).toBeLessThan(1);
		await page.viewport(800, 700);
		const padded = main.firstElementChild!.getBoundingClientRect();
		expect(
			padded.left - main.getBoundingClientRect().left,
		).toBeGreaterThanOrEqual(24);
		await page.viewport(375, 700);
		const small = main.firstElementChild!.getBoundingClientRect();
		expect(small.left - main.getBoundingClientRect().left).toBe(12);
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

	it("translates the menu, the navigation's name and the skip link", async () => {
		await narrow();
		const screen = await render(Harness);
		await expect
			.element(screen.getByRole("link", { name: "Zum Hauptinhalt springen" }))
			.toBeInTheDocument();
		await screen.getByText("Menü").click();
		await expect
			.element(screen.getByRole("navigation", { name: "Haupt" }))
			.toBeVisible();
	});
});

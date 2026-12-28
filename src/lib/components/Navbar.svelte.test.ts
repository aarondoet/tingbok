import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../tests/helpers/axe.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import Navbar from "./Navbar.svelte";
import Example from "./Navbar.example.svelte";

useLocale("en");

const items = [
	{ label: "Dashboard", href: "/" },
	{ label: "Protocols", href: "/protocols", current: true },
];

describe("Navbar", () => {
	it("lists real links in a row, marking the current page, accessible in both themes", async () => {
		const screen = await render(Navbar, { items, class: "mt-1" });
		const nav = screen.getByRole("navigation", { name: "Main" });
		expect(nav.element().className).toBe("mt-1");
		expect(nav.element().querySelector("ul")?.className).toContain(
			"items-center",
		);
		await expect
			.element(nav.getByRole("link", { name: "Protocols" }))
			.toHaveAttribute("aria-current", "page");
		expect(
			nav
				.getByRole("link", { name: "Dashboard" })
				.element()
				.hasAttribute("aria-current"),
		).toBe(false);
		await userEvent.tab();
		expect(document.activeElement?.getAttribute("href")).toBe("/");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("draws the icon of an entry, and nothing for an icon it does not know", async () => {
		const screen = await render(Navbar, {
			items: [
				{ label: "Todos", href: "/todos", icon: "square-check" },
				{ label: "Other", href: "/other", icon: "sparkles" },
			],
		});
		const icons = (name: string) =>
			screen.getByRole("link", { name }).element().querySelectorAll("svg");
		expect(icons("Todos")).toHaveLength(1);
		expect(icons("Other")).toHaveLength(0);
		expect(screen.container.textContent).not.toContain("sparkles");
	});

	it("shows links to the same page, as two plugins may add them", async () => {
		const twice = [
			{ label: "Minutes", href: "/protocols" },
			{ label: "Archive", href: "/protocols" },
		];
		const screen = await render(Navbar, {
			items: twice,
			more: { label: "More", items: twice, current: false },
		});
		for (const { label } of twice) {
			await expect
				.element(screen.getByRole("link", { name: label }))
				.toBeVisible();
		}
		await screen.getByRole("button", { name: "More" }).click();
		await expect
			.element(screen.getByRole("menuitem", { name: "Archive" }))
			.toBeVisible();
	});

	it("stacks the links when vertical", async () => {
		const screen = await render(Navbar, { items, vertical: true });
		expect(screen.container.querySelector("ul")?.className).toContain(
			"flex-col",
		);
	});

	it("ends the row with a More menu holding its entries, marked current when one is", async () => {
		const screen = await render(Navbar, {
			items,
			more: {
				label: "More",
				items: [
					{ label: "Meeting types", href: "/meeting-types", current: true },
					{ label: "Reports", href: "/reports" },
				],
				current: true,
			},
		});
		const trigger = screen.getByRole("button", { name: "More" });
		await expect.element(trigger).toHaveAttribute("aria-haspopup", "menu");
		await trigger.click();
		await expect
			.element(screen.getByRole("menuitem", { name: "Meeting types" }))
			.toHaveAttribute("aria-current", "page");
		await expect
			.element(screen.getByRole("menuitem", { name: "Reports" }))
			.toHaveAttribute("href", "/reports");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("keeps the More menu's name plain when none of its entries is current", async () => {
		const screen = await render(Navbar, {
			items,
			more: {
				label: "More",
				items: [{ label: "Reports", href: "/reports" }],
				current: false,
			},
		});
		await expect
			.element(screen.getByRole("button", { name: "More" }))
			.not.toHaveClass("underline");
	});

	it("renders its gallery example", async () => {
		const screen = await render(Example);
		await expect
			.element(screen.getByRole("link", { name: "Protocols" }))
			.toHaveAttribute("aria-current", "page");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});
});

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

	it("stacks the links when vertical", async () => {
		const screen = await render(Navbar, { items, vertical: true });
		expect(screen.container.querySelector("ul")?.className).toContain(
			"flex-col",
		);
	});

	it("renders its gallery example", async () => {
		const screen = await render(Example);
		await expect
			.element(screen.getByRole("link", { name: "Protocols" }))
			.toHaveAttribute("aria-current", "page");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});
});

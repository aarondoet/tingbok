import { createRawSnippet } from "svelte";
import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import BreadcrumbExample from "./Breadcrumb.example.svelte";
import Card from "./Card.svelte";
import CardExample from "./Card.example.svelte";
import EmptyState from "./EmptyState.svelte";
import EmptyStateExample from "./EmptyState.example.svelte";

useLocale("en");

const text = (html: string) =>
	createRawSnippet(() => ({ render: () => `<span>${html}</span>` }));

describe("Breadcrumb", () => {
	it("links the pages above and marks the current one, accessible in both themes", async () => {
		const screen = await render(BreadcrumbExample);
		const nav = screen.getByRole("navigation", { name: "Breadcrumb" });
		await expect.element(nav).toBeVisible();
		const links = nav.getByRole("link").all();
		expect(links.map((link) => link.element().getAttribute("href"))).toEqual([
			"#types",
			"#board",
		]);
		const current = nav.getByText("Protocol of 24 December");
		await expect.element(current).toHaveAttribute("aria-current", "page");
		expect(current.element().closest("a")).toBeNull();
		await userEvent.tab();
		expect(document.activeElement).toBe(links[0]!.element());
		await forEachPointer(async (mode) => {
			expect(
				links[0]!.element().getBoundingClientRect().height,
			).toBeGreaterThanOrEqual(mode === "coarse" ? 44 : 24);
		});
		await expectNoAxeViolationsInBothThemes(screen.container);
	});
});

describe("Card", () => {
	it("is a section named by its title, with actions and a footer", async () => {
		const screen = await render(CardExample);
		const card = screen.getByRole("region", { name: "Board meeting" });
		await expect.element(card).toBeVisible();
		await expect
			.element(card.getByRole("heading", { level: 2 }))
			.toHaveTextContent("Board meeting");
		await expect
			.element(card.getByRole("button", { name: "Edit" }))
			.toBeVisible();
		await expect.element(card.getByText("12 protocols")).toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("takes a heading level, extra classes and attributes, and works without a title", async () => {
		const screen = await render(Card, {
			title: "Upcoming",
			level: 3,
			class: "mt-1",
			"data-testid": "card",
			children: text("Soon"),
		});
		await expect
			.element(screen.getByRole("heading", { level: 3, name: "Upcoming" }))
			.toBeVisible();
		expect(screen.getByTestId("card").element().className).toContain("mt-1");
		const plain = await render(Card, {
			footer: text("Footer"),
			children: text("Plain"),
		});
		expect(plain.container.querySelector("section")).toBeNull();
		expect(plain.container.querySelector("footer")?.textContent).toBe("Footer");
	});
});

describe("EmptyState", () => {
	it("explains the empty list and offers an action, accessible in both themes", async () => {
		const screen = await render(EmptyStateExample);
		await expect
			.element(
				screen.getByRole("heading", { level: 2, name: "No protocols yet" }),
			)
			.toBeVisible();
		await expect
			.element(screen.getByRole("link", { name: "Create the first protocol" }))
			.toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("needs only its title", async () => {
		const screen = await render(EmptyState, {
			title: "Nothing found",
			level: 3,
			class: "mt-1",
		});
		await expect
			.element(screen.getByRole("heading", { level: 3, name: "Nothing found" }))
			.toBeVisible();
		expect(screen.container.firstElementChild?.className).toContain("mt-1");
	});
});

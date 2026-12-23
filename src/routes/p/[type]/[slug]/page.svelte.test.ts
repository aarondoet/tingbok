import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import Page from "./+page.svelte";

useLocale("en");

const base = {
	slug: "b-2026-12-24",
	type: "b",
	typeName: "Board",
	date: "2026-12-24",
	badges: [],
};

describe("the public protocol page", () => {
	it("shows the title, the PDF link and the text", async () => {
		const screen = await render(Page, {
			data: {
				...base,
				outline: [{ kind: "heading", level: 2, title: "Welcome" }],
			},
		} as never);
		await expect
			.element(screen.getByRole("heading", { level: 1 }))
			.toHaveTextContent("Board, 2026-12-24");
		await expect
			.element(screen.getByRole("link", { name: /PDF/ }))
			.toHaveAttribute("href", "/p/b/b-2026-12-24/export.pdf");
		await expect.element(screen.getByText("Welcome")).toBeVisible();
		await expectNoAxeViolationsInBothThemes();
	});

	it("says so when the text is empty", async () => {
		const screen = await render(Page, {
			data: { ...base, outline: [] },
		} as never);
		await expect.element(screen.getByText(/no text yet/)).toBeVisible();
	});
});

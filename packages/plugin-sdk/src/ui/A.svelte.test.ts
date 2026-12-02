import { createRawSnippet } from "svelte";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";

import { userEvent } from "vitest/browser";
import Example from "./A.example.svelte";
import A from "./A.svelte";

const text = (value: string) =>
	createRawSnippet(() => ({ render: () => `<span>${value}</span>` }));

describe("A", () => {
	it("renders underlined links that are recognisable without colour", async () => {
		const screen = await render(Example);
		const link = screen.getByRole("link", { name: "agenda" });
		await expect.element(link).toHaveAttribute("href", "#agenda");
		expect(getComputedStyle(link.element()).textDecorationLine).toBe(
			"underline",
		);
		await expect
			.element(screen.getByRole("link", { name: "Example site" }))
			.toHaveAttribute("target", "_blank");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("is reached with the keyboard and shows a focus outline", async () => {
		const screen = await render(A, {
			href: "/docs",
			class: "font-bold",
			children: text("Docs"),
		});
		await userEvent.tab();
		const link = screen.getByRole("link", { name: "Docs" }).element();
		expect(document.activeElement).toBe(link);
		expect(getComputedStyle(link).outlineStyle).toBe("solid");
		expect(link.className).toContain("font-bold");
	});
});

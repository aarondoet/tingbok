import { createRawSnippet } from "svelte";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../tests/helpers/axe.ts";
import Sidebar from "./Sidebar.svelte";
import Example from "./Sidebar.example.svelte";

describe("Sidebar", () => {
	it("is a complementary region named by its label, accessible in both themes", async () => {
		const screen = await render(Sidebar, {
			label: "Administration",
			class: "w-56",
			children: createRawSnippet(() => ({
				render: () => '<a href="/admin/types">Meeting types</a>',
			})),
		});
		const aside = screen.getByRole("complementary", { name: "Administration" });
		await expect.element(aside).toBeVisible();
		expect(aside.element().className).toContain("w-56");
		await expect
			.element(aside.getByRole("link", { name: "Meeting types" }))
			.toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("renders its gallery example", async () => {
		const screen = await render(Example);
		await expect
			.element(
				screen
					.getByRole("complementary", { name: "Administration" })
					.getByRole("link", { name: "Plugins" }),
			)
			.toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});
});

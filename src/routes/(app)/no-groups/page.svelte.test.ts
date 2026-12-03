import { expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import Page from "./+page.svelte";

useLocale("de");

it("explains the missing groups, links on by keyboard, and is accessible in both themes", async () => {
	const screen = await render(Page, {
		data: { redirect: "/meetings" },
	} as never);
	await expect
		.element(
			screen.getByRole("heading", { level: 1, name: "Keine Gruppen erhalten" }),
		)
		.toBeVisible();
	const link = screen.getByRole("link", { name: "Weiter" });
	await expect.element(link).toHaveAttribute("href", "/meetings");
	await userEvent.tab();
	await expect.element(link).toHaveFocus();
	await forEachPointer(async (mode) => {
		const { height } = link.element().getBoundingClientRect();
		expect(height).toBeGreaterThanOrEqual(mode === "coarse" ? 44 : 24);
	});
	await expectNoAxeViolationsInBothThemes(screen.container);
});

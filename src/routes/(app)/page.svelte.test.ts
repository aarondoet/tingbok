import { expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../tests/helpers/axe.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import Page from "./+page.svelte";

useLocale("de");

it("shows its heading, accessible in both themes", async () => {
	const screen = await render(Page);
	await expect
		.element(screen.getByRole("heading", { level: 1, name: "Startseite" }))
		.toBeVisible();
	await expectNoAxeViolationsInBothThemes(screen.container);
});

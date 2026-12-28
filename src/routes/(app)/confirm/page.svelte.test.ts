import { expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import Page from "./+page.svelte";

useLocale("de");

const page = (problem?: string) =>
	render(Page, {
		data: { redirect: "/p/board/1", minutes: 5, problem },
	} as never);

it("leads to signing in again and back by keyboard, and is accessible in both themes", async () => {
	const screen = await page();
	await expect
		.element(
			screen.getByRole("heading", { level: 1, name: "Identität bestätigen" }),
		)
		.toBeVisible();
	await expect
		.element(screen.getByText("Das gilt in diesem Browser 5 Minuten lang."))
		.toBeVisible();
	expect(screen.getByRole("alert").query()).toBeNull();
	const button = screen.getByRole("button", { name: "Erneut anmelden" });
	const back = screen.getByRole("link", { name: "Ohne Bestätigung zurück" });
	await expect.element(back).toHaveAttribute("href", "/p/board/1");
	await userEvent.tab();
	await expect.element(button).toHaveFocus();
	await userEvent.tab();
	await expect.element(back).toHaveFocus();
	await forEachPointer(async (mode) => {
		for (const target of [button, back]) {
			const { height } = target.element().getBoundingClientRect();
			expect(height).toBeGreaterThanOrEqual(mode === "coarse" ? 44 : 24);
		}
	});
	await expectNoAxeViolationsInBothThemes(screen.container);
});

it("says what went wrong", async () => {
	const screen = await page("other-user");
	await expect
		.element(screen.getByRole("alert"))
		.toHaveTextContent(
			"Die Anmeldung erfolgte mit einem anderen Konto. Nötig ist das Konto, das hier angemeldet ist.",
		);
	await expectNoAxeViolationsInBothThemes(screen.container);
});

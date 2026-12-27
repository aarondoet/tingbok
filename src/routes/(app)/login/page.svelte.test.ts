import { expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import Page from "./+page.svelte";

useLocale("de");

it("offers signing in by keyboard, announces a problem, and is accessible in both themes", async () => {
	const screen = await render(Page, {
		data: { redirect: "/", problem: "failed" },
	} as never);
	await expect
		.element(screen.getByRole("heading", { level: 1, name: "Anmelden" }))
		.toBeVisible();
	const alert = screen.getByRole("alert");
	await expect.element(alert).toBeVisible();
	expect(alert.element().textContent).toContain(
		"Die Anmeldung hat nicht geklappt.",
	);
	const button = screen.getByRole("button", { name: "Anmelden" });
	await userEvent.tab();
	await expect.element(button).toHaveFocus();
	await forEachPointer(async (mode) => {
		const { height } = button.element().getBoundingClientRect();
		expect(height).toBeGreaterThanOrEqual(mode === "coarse" ? 44 : 24);
	});
	await expectNoAxeViolationsInBothThemes(screen.container);
});

it("shows why a plugin refused the sign-in, as plain text", async () => {
	const screen = await render(Page, {
		data: {
			redirect: "/",
			problem: "refused",
			reason: "Nur <b>Mitglieder</b>",
		},
	} as never);
	await expect
		.element(screen.getByRole("alert"))
		.toHaveTextContent(
			"Die Anmeldung ist hier nicht möglich: Nur <b>Mitglieder</b>",
		);
});

it("shows the rate-limit notice", async () => {
	const screen = await render(Page, {
		data: { redirect: "/", problem: "rate-limited" },
	} as never);
	const alert = screen.getByRole("alert");
	await expect.element(alert).toBeVisible();
	expect(alert.element().textContent).toContain("Zu viele Anmeldeversuche.");
});

it.each([
	["session-ended", "das Konto nicht mehr bestätigt"],
	["session-expired", "eine Weile nicht erreichbar war"],
	["signed-out", "Die Sitzung wurde beendet. Zum Fortfahren"],
])("explains why the session has ended (%s)", async (problem, text) => {
	const screen = await render(Page, {
		data: { redirect: "/", problem },
	} as never);
	const alert = screen.getByRole("alert");
	await expect.element(alert).toBeVisible();
	expect(alert.element().textContent).toContain(text);
});

import { expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../tests/helpers/axe.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import Page from "./+page.svelte";

useLocale("de");

const row = {
	id: "1",
	slug: "board-2026-12-24",
	status: "draft",
	typeName: "Vorstand",
	typeShortName: "board",
	hasInternal: false,
	date: "2026-12-24",
};

it("shows its heading and the empty lists, accessible in both themes", async () => {
	const screen = await render(Page, {
		data: { upcoming: [], recent: [] },
	} as never);
	await expect
		.element(screen.getByRole("heading", { level: 1, name: "Startseite" }))
		.toBeVisible();
	await expect
		.element(screen.getByText("Keine anstehenden Sitzungen."))
		.toBeVisible();
	await expectNoAxeViolationsInBothThemes(screen.container);
});

it("lists the protocols with links, accessible in both themes", async () => {
	const screen = await render(Page, {
		data: { upcoming: [row], recent: [{ ...row, id: "2", slug: "b-2" }] },
	} as never);
	await expect
		.element(
			screen.getByRole("heading", { level: 2, name: "Anstehende Sitzungen" }),
		)
		.toBeVisible();
	await expect
		.element(screen.getByRole("link", { name: "Alle Protokolle" }))
		.toBeVisible();
	await expectNoAxeViolationsInBothThemes(screen.container);
});

it("links to all protocols when only recent ones exist", async () => {
	const screen = await render(Page, {
		data: { upcoming: [], recent: [row] },
	} as never);
	await expect
		.element(screen.getByRole("link", { name: "Alle Protokolle" }))
		.toBeVisible();
});

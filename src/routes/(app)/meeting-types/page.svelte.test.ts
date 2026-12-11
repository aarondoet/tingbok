import { describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import Page from "./+page.svelte";

useLocale("en");

const types = [
	{
		id: "5c7e4d2a-0000-4000-8000-000000000001",
		name: "Open council",
		shortName: "Oc",
		anonymousRead: true,
		canManage: true,
	},
	{
		id: "5c7e4d2a-0000-4000-8000-000000000002",
		name: "Private board",
		shortName: "Pb",
		anonymousRead: false,
		canManage: false,
	},
];

describe("the meeting types list page", () => {
	it("lists the types the user may read, with their short names and anonymous reading", async () => {
		const screen = await render(Page, {
			data: { types, canCreate: false, deleted: false },
		} as never);
		await expect
			.element(screen.getByRole("heading", { level: 1, name: "Meeting types" }))
			.toBeVisible();
		const rows = screen.getByRole("row");
		expect(rows.nth(1).element().textContent).toContain("Open council");
		expect(rows.nth(1).element().textContent).toContain("Without sign-in");
		expect(rows.nth(2).element().textContent).toContain("Signed-in users only");
	});

	it("links only the types the user may manage to their settings", async () => {
		const screen = await render(Page, {
			data: { types, canCreate: false, deleted: false },
		} as never);
		await expect
			.element(screen.getByRole("link", { name: "Settings of Open council" }))
			.toHaveAttribute("href", `/meeting-types/${types[0]!.id}`);
		await expect
			.element(screen.getByRole("link", { name: /Settings of Private/ }))
			.not.toBeInTheDocument();
	});

	it("offers creating a type to an administrator, and announces a deletion", async () => {
		const screen = await render(Page, {
			data: { types, canCreate: true, deleted: true },
		} as never);
		await expect
			.element(screen.getByRole("link", { name: "New meeting type" }))
			.toHaveAttribute("href", "/meeting-types/new");
		expect(screen.getByRole("status").element().textContent).toContain(
			"The meeting type was deleted.",
		);
	});

	it("says when there are no types to show", async () => {
		const screen = await render(Page, {
			data: { types: [], canCreate: false, deleted: false },
		} as never);
		await expect
			.element(screen.getByText("No meeting types yet."))
			.toBeVisible();
		expect(page.getByRole("table").query()).toBeNull();
	});

	it("is accessible in both themes", async () => {
		const screen = await render(Page, {
			data: { types, canCreate: true, deleted: false },
		} as never);
		await expectNoAxeViolationsInBothThemes(screen.container);
	});
});

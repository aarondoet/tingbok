import { expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import Page from "./+page.svelte";

// The remote form as the page calls it: its fields spread onto the inputs.
vi.mock("#lib/remote/templates.remote.ts", () => {
	const field = () => ({
		as: (type: string) => ({ type, name: "name" }),
		issues: () => [{ message: "Enter a name of 1 to 80 characters." }],
	});
	return {
		create: Object.assign(
			{ method: "POST", action: "?/remote=create" },
			{ fields: { name: field() } },
		),
	};
});

useLocale("en");

const data = {
	templates: [
		{ id: "t-1", name: "Letterhead", version: 4, usedBy: ["Board", "Club"] },
		{ id: "t-2", name: "Plain", version: 2, usedBy: [] },
	],
	deleted: false,
};

it("lists the templates with their versions and the types that use them", async () => {
	const screen = await render(Page, { data } as never);
	await expect
		.element(screen.getByRole("heading", { level: 1, name: "PDF templates" }))
		.toBeVisible();
	await expect
		.element(screen.getByRole("link", { name: "Letterhead" }))
		.toHaveAttribute("href", expect.stringContaining("/admin/templates/t-1"));
	await expect
		.element(screen.getByRole("cell", { name: "Board, Club" }))
		.toBeVisible();
	await expect
		.element(screen.getByRole("cell", { name: "No meeting type" }))
		.toBeVisible();
	await expect
		.element(screen.getByText("Enter a name of 1 to 80 characters."))
		.toBeVisible();
	await expect.element(screen.getByRole("status")).not.toBeInTheDocument();
	await expectNoAxeViolationsInBothThemes(screen.container);
});

it("says so when there is no template, and when one was deleted", async () => {
	const screen = await render(Page, {
		data: { templates: [], deleted: true },
	} as never);
	await expect
		.element(screen.getByText(/There are no templates yet/))
		.toBeVisible();
	await expect
		.element(screen.getByText(/The template was deleted\./))
		.toBeVisible();
	await expect.element(screen.getByRole("table")).not.toBeInTheDocument();
});

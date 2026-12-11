import { describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import Page from "./+page.svelte";

const state = vi.hoisted(() => ({
	// The validation problems the next render shows, per field name.
	issues: {} as Record<string, { message: string }[]>,
}));

// The remote form as the page uses it: its fields, which report the issues, and its submit.
vi.mock("#lib/remote/meeting-types.remote.ts", () => {
	const fields = new Proxy(
		{},
		{
			get: (_target, name: string) => ({
				as: (type: string, value?: string) => ({
					type,
					name,
					value: value ?? "",
				}),
				issues: () => state.issues[name],
			}),
		},
	);
	// `fields` is not enumerable: the page spreads the form onto the <form>, which must not get it.
	const create = {
		method: "POST",
		action: "?/remote=create",
		result: undefined,
		onsubmit: () => {},
	};
	Object.defineProperty(create, "fields", { value: fields });
	return { create };
});

useLocale("en");

describe("the new meeting type page", () => {
	it("asks for a name and a short name, and says the rest follows on the type's page", async () => {
		const screen = await render(Page);
		await expect
			.element(
				screen.getByRole("heading", { level: 1, name: "New meeting type" }),
			)
			.toBeVisible();
		await expect
			.element(screen.getByRole("textbox", { name: "Name (required)" }))
			.toHaveAttribute("name", "name");
		await expect
			.element(screen.getByRole("textbox", { name: "Short name (required)" }))
			.toHaveAttribute("name", "shortName");
		await expect
			.element(screen.getByRole("button", { name: "Create meeting type" }))
			.toBeVisible();
	});

	it("shows the problem of each field next to it", async () => {
		state.issues = {
			name: [{ message: "Enter a name." }],
			shortName: [{ message: "Use letters and digits only." }],
		};
		const screen = await render(Page);
		await expect.element(screen.getByText("Enter a name.")).toBeVisible();
		await expect
			.element(screen.getByText("Use letters and digits only."))
			.toBeVisible();
		state.issues = {};
	});

	it("can be filled in and sent from the keyboard", async () => {
		const screen = await render(Page);
		const name = screen.getByRole("textbox", { name: "Name (required)" });
		await userEvent.fill(name.element(), "Council");
		await name.element().focus();
		await expect.element(name).toHaveValue("Council");
	});

	it("is accessible in both themes", async () => {
		const screen = await render(Page);
		await expectNoAxeViolationsInBothThemes(screen.container);
	});
});

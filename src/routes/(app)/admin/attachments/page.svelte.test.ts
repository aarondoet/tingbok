import { expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import Page from "./+page.svelte";

// The remote form as the page calls it: its fields spread onto the inputs.
vi.mock("#lib/remote/attachments.remote.ts", () => {
	const field = (name: string) => ({
		as: (type: string, value?: string) => ({ type, name, value }),
		issues: () =>
			name === "mimeTypes" ? [{ message: "Not a media type" }] : [],
	});
	return {
		saveLimits: Object.assign(
			{ method: "POST", action: "?/remote=saveLimits" },
			{
				fields: {
					maxMegabytes: field("maxMegabytes"),
					mimeTypes: field("mimeTypes"),
				},
			},
		),
	};
});

useLocale("en");

const data = {
	maxMegabytes: 25,
	mimeTypes: "application/pdf\nimage/png",
	saved: false,
};

it("shows the limits in a form that works without JavaScript", async () => {
	const screen = await render(Page, { data } as never);
	await expect
		.element(screen.getByRole("heading", { level: 1, name: "Attachments" }))
		.toBeVisible();
	await expect
		.element(screen.getByRole("textbox", { name: /Largest file/ }))
		.toHaveValue("25");
	await expect
		.element(screen.getByRole("textbox", { name: /Allowed media types/ }))
		.toHaveValue("application/pdf\nimage/png");
	await expect.element(screen.getByText("Not a media type")).toBeVisible();
	await expect.element(screen.getByRole("status")).not.toBeInTheDocument();
	await expectNoAxeViolationsInBothThemes(screen.container);
});

it("says the limits were saved", async () => {
	const screen = await render(Page, {
		data: { ...data, saved: true },
	} as never);
	await expect
		.element(screen.getByRole("status"))
		.toHaveTextContent("The limits were saved.");
});

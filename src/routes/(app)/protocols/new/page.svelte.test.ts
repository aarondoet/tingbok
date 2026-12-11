import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import Page from "./+page.svelte";

vi.mock("#lib/remote/protocols.remote.ts", () => {
	const fields = new Proxy(
		{},
		{
			get: (_target, name: string) => ({
				as: (type: string) => ({ type, name, value: "" }),
				issues: () => undefined,
			}),
		},
	);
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

const types = [
	{
		id: "5c7e4d2a-0000-4000-8000-0000000000aa",
		name: "Board",
		shortName: "Board",
	},
];

describe("the new protocol page", () => {
	it("asks for the meeting type and the date, and says the list works without JavaScript", async () => {
		const screen = await render(Page, { data: { types } } as never);
		await expect
			.element(screen.getByRole("heading", { level: 1, name: "New protocol" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("combobox", { name: /Meeting type/ }))
			.toBeVisible();
		await expect.element(screen.getByRole("checkbox")).toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("says when the user may create no protocol", async () => {
		const screen = await render(Page, { data: { types: [] } } as never);
		await expect
			.element(
				screen.getByText("You may not create protocols of any meeting type."),
			)
			.toBeVisible();
	});
});

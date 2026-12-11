import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import Page from "./+page.svelte";

const state = vi.hoisted(() => ({
	// The validation problems the next render shows, per field name.
	issues: {} as Record<string, { message: string }[]>,
}));

vi.mock("#lib/remote/protocols.remote.ts", () => {
	const fields = new Proxy(
		{},
		{
			get: (_target, name: string) => ({
				as: (type: string) => ({ type, name, value: "" }),
				issues: () => state.issues[name],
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

	it("renders an option without a value as an empty value (Svelte's fallback)", async () => {
		const screen = await render(Page, {
			data: {
				types: [{ id: undefined, name: "Broken", shortName: "?" }],
			},
		} as never);
		const option = screen.container.querySelector<HTMLOptionElement>(
			"select option:last-child",
		);
		expect(option?.value).toBe("");
		// An update that keeps the value keeps the empty value too.
		await screen.rerender({
			data: { types: [{ id: undefined, name: "Renamed", shortName: "?" }] },
		} as never);
		expect(
			screen.container.querySelector<HTMLOptionElement>(
				"select option:last-child",
			)?.value,
		).toBe("");
	});

	it("shows a date that is not a calendar date on the date field", async () => {
		state.issues.date = [{ message: "Enter a real date as YYYY-MM-DD." }];
		const screen = await render(Page, { data: { types } } as never);
		await expect
			.element(screen.getByText("Enter a real date as YYYY-MM-DD."))
			.toBeVisible();
		state.issues = {};
	});

	it("offers every type the user may create protocols of", async () => {
		const screen = await render(Page, {
			data: {
				types: [
					...types,
					{
						id: "5c7e4d2a-0000-4000-8000-0000000000bb",
						name: "Council",
						shortName: "Council",
					},
				],
			},
		} as never);
		expect(screen.container.querySelectorAll("option")).toHaveLength(2);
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

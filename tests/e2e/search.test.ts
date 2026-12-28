import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { expect, test } from "./test.ts";

/*
 * The search journeys: the anonymous search page on public pages and the signed-in one, both GET forms that
 * answer without JavaScript (the no-JS project runs the tagged ones with JavaScript off).
 */
test.describe("search", () => {
	test(
		"an anonymous visitor searches the public page, which answers without JavaScript",
		{ tag: "@no-js" },
		async ({ page, expectAccessible }) => {
			await page.goto("/p/x/builtin/search");
			await expect(page.getByRole("heading", { level: 1 })).toHaveText(
				"Search",
			);
			// The page's own form: the public header gets a search field with the same button once the page runs.
			await expect(
				page
					.getByRole("main")
					.getByRole("button", { name: "Search", exact: true }),
			).toBeVisible();
			await page.goto("/p/x/builtin/search?q=zzz-nothing-here");
			await expect(
				page.getByText("Nothing matched. Try other words or a filter."),
			).toBeVisible();
			await expectAccessible();
		},
	);

	test(
		"a signed-in user searches from the navigation field and sees the results page",
		{ tag: "@no-js" },
		async ({ page, expectAccessible }) => {
			const email = `search-${crypto.randomUUID()}@example.org`;
			await upsertMockUser({ name: "Sara Search", email });
			await signInAs(page, email);
			await page.goto("/");
			const field = page.getByRole("search").first();
			await field.getByRole("searchbox").fill("zzz-nothing-here");
			await field.getByRole("button", { name: "Search", exact: true }).click();
			await expect(page).toHaveURL(/\/x\/builtin\/search\?q=zzz-nothing-here/);
			await expect(
				page.getByText("Nothing matched. Try other words or a filter."),
			).toBeVisible();
			await expectAccessible();
		},
	);

	test("somebody narrows a search down by the kind, its filters and the meeting type", async ({
		page,
		gotoHydrated,
		expectAccessible,
	}) => {
		const email = `search-${crypto.randomUUID()}@example.org`;
		await upsertMockUser({ name: "Frida Filter", email });
		await signInAs(page, email);
		await gotoHydrated("/x/builtin/search");
		const form = page.getByRole("main").getByRole("search");
		// The filters are there before the first search, and those of a kind as soon as it is the only one ticked.
		const todo = form.getByRole("checkbox", { name: "Todo" });
		await todo.check();
		const filters = form.getByRole("group", { name: "More filters: Todo" });
		await filters.getByRole("checkbox", { name: "Open", exact: true }).check();
		await filters.getByRole("checkbox", { name: "Done", exact: true }).check();
		// The people plugin replaces the text field for handles with its picker.
		await expect(
			filters.getByRole("combobox", { name: /Assignee/ }),
		).toBeVisible();
		await expectAccessible();
		await form.getByRole("button", { name: "Search", exact: true }).click();
		await expect(page).toHaveURL(/kind=builtin%3Atodos%2Ftodo/);
		await expect(todo).toBeChecked();
		await expect(
			form.getByRole("checkbox", { name: /^Todo \(\d+\)$/ }),
		).toBeVisible();
		await expect(
			filters.getByRole("checkbox", { name: "Open", exact: true }),
		).toBeChecked();
		await expect(
			filters.getByRole("checkbox", { name: "Done", exact: true }),
		).toBeChecked();
		await expect(page.getByRole("main").getByText(/\d+ results/)).toBeVisible();
	});

	test(
		"the filters work without JavaScript, also with several kinds",
		{ tag: "@no-js" },
		async ({ page }) => {
			const email = `search-${crypto.randomUUID()}@example.org`;
			await upsertMockUser({ name: "Norma Noscript", email });
			await signInAs(page, email);
			await page.goto("/x/builtin/search?kind=builtin%3Atodos%2Ftodo");
			const form = page.getByRole("main").getByRole("search");
			await expect(
				form.getByRole("group", { name: "More filters: Todo" }),
			).toBeVisible();
			await form.getByRole("checkbox", { name: /^Person / }).check();
			await form.getByRole("button", { name: "Search", exact: true }).click();
			await expect(page).toHaveURL(/kind=.*&kind=/);
			await expect(
				form.getByRole("checkbox", { name: /^Todo / }),
			).toBeChecked();
			await expect(
				form.getByRole("checkbox", { name: /^Person / }),
			).toBeChecked();
			await expect(page.getByText(/\d+ results/)).toBeVisible();
		},
	);
});

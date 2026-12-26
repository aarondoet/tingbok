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
});
